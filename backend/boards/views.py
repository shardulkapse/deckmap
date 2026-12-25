import logging
from pathlib import PurePath

from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.db import DataError, transaction
from django.db.models import Prefetch, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import (
    APIException,
    NotAuthenticated,
    NotFound,
    PermissionDenied,
    ValidationError,
)
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import (
    SAFE_METHODS,
    AllowAny,
    BasePermission,
    IsAuthenticated,
    IsAuthenticatedOrReadOnly,
)
from rest_framework.response import Response
from rest_framework.views import APIView

from . import pdf, processing, storage
from .diagram_output import DiagramRejected
from .gemini import GeminiError
from .models import Board, CardLink, Document, Figure, Slide
from .serializers import (
    BoardSerializer,
    BoardSummarySerializer,
    CardLinkSerializer,
    CardSerializer,
    DiagramRequestSerializer,
    SceneSerializer,
    WeakSpotSerializer,
)

logger = logging.getLogger(__name__)


class SceneConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "This board has newer changes. Reload it before saving."
    default_code = "scene_conflict"


class SceneTooLarge(APIException):
    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_detail = "This board is too large to save."
    default_code = "scene_too_large"


class PdfTooLarge(APIException):
    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_detail = f"This PDF is over {pdf.MAX_BYTES // 1024**2} MB."
    default_code = "pdf_too_large"


class StorageUnavailable(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "The PDF couldn't be stored. Try again shortly."
    default_code = "storage_unavailable"


class MapNotReady(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "This board's map isn't ready."
    default_code = "map_not_ready"


class AiLimitReached(APIException):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_code = "ai_limit_reached"


class DiagramFailed(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "The diagram couldn't be made. Try again."
    default_code = "diagram_failed"


def may_use_ai(user):
    return user.clerk_user_id in settings.AI_ALLOWED_USERS


class MayUseAiOrReadOnly(BasePermission):
    """List it after IsAuthenticated, which turns away anyone without an account."""

    message = "Only approved accounts can upload PDFs or use the AI."

    def has_permission(self, request, view):
        return request.method in SAFE_METHODS or may_use_ai(request.user)


def get_board(request, board_id, boards=Board.objects):
    """Finds a board this person may open: one of their own, or the sample."""
    signed_in = request.user.is_authenticated
    visible = Q(is_sample=True)
    if signed_in:
        visible |= Q(owner=request.user)

    board = boards.filter(visible, id=board_id).first()
    if board is None:
        # The same answer whether the board is missing or someone else's, so it
        # doesn't reveal which boards exist.
        raise NotFound if signed_in else NotAuthenticated
    return board


def get_editable_board(request, board_id):
    board = get_board(request, board_id, Board.objects.defer("scene"))
    if board.is_sample:
        raise PermissionDenied("The sample board is read-only.")
    return board


class BoardList(APIView):
    # Checked before the body is read, so a refused upload costs nothing.
    permission_classes = [IsAuthenticated, MayUseAiOrReadOnly]
    parser_classes = [MultiPartParser]

    def get(self, request):
        boards = (
            Board.objects.filter(owner=request.user, is_sample=False)
            .defer("scene")
            .order_by("-updated_at")
        )
        return Response(
            {
                "can_create": may_use_ai(request.user),
                "boards": BoardSummarySerializer(boards, many=True).data,
            }
        )

    def post(self, request):
        # Django has no limit on file size, so check before it reads the body. The
        # extra 10 KB is for the form around the file.
        if int(request.META.get("CONTENT_LENGTH") or 0) > pdf.MAX_BYTES + 10 * 1024:
            raise PdfTooLarge
        file = request.FILES.get("file")
        if file is None:
            raise ValidationError({"file": ["Choose a PDF."]})
        if file.size > pdf.MAX_BYTES:
            raise PdfTooLarge
        try:
            slides = pdf.read_slides(file)
        except pdf.PdfRejected as error:
            raise ValidationError({"file": [str(error)]}) from error

        # The file goes first: if we stop halfway, an unused file is left over
        # rather than a board whose PDF is missing.
        try:
            storage_key = storage.save_pdf(file)
        except storage.StorageError as error:
            logger.exception("Couldn't store a PDF")
            raise StorageUnavailable from error
        try:
            board = self.create_board(request.user, file.name, storage_key, slides)
        except Exception:
            storage.delete_pdf(storage_key)
            raise
        return Response(BoardSummarySerializer(board).data, status.HTTP_201_CREATED)

    @transaction.atomic
    def create_board(self, owner, filename, storage_key, slides):
        title = PurePath(filename).stem.strip()[:200] or "Untitled"
        board = Board.objects.create(owner=owner, title=title)
        document = Document.objects.create(
            board=board,
            filename=filename,
            storage_key=storage_key,
            page_count=len(slides),
        )
        Slide.objects.bulk_create(
            Slide(document=document, number=number, text=text)
            for number, text in enumerate(slides, start=1)
        )
        return board


class SampleBoard(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        board_id = Board.objects.filter(is_sample=True).values_list("id", flat=True).first()
        if board_id is None:
            raise NotFound("There is no sample board yet.")
        return Response({"id": board_id})


class BoardDetail(APIView):
    # Lets anyone reach get(), where get_board only shows them the sample.
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, board_id):
        return Response(BoardSerializer(get_board(request, board_id)).data)

    def patch(self, request, board_id):
        board = get_editable_board(request, board_id)
        serializer = BoardSummarySerializer(board, data=request.data)
        serializer.is_valid(raise_exception=True)
        board.title = serializer.validated_data["title"]
        # Only these columns: a full save could undo an autosave made meanwhile.
        board.save(update_fields=["title", "updated_at"])
        return Response(BoardSummarySerializer(board).data)

    def delete(self, request, board_id):
        board = get_editable_board(request, board_id)
        # None for a board made without a PDF.
        storage_key = (
            Document.objects.filter(board=board)
            .values_list("storage_key", flat=True)
            .first()
        )
        board.delete()
        if storage_key:
            storage.delete_pdf(storage_key)
        return Response(status=status.HTTP_204_NO_CONTENT)


class BoardScene(APIView):
    def put(self, request, board_id):
        try:
            serializer = SceneSerializer(data=request.data)
        except RequestDataTooBig as error:
            raise SceneTooLarge from error  # Django would answer with a plain 400.
        serializer.is_valid(raise_exception=True)
        version = serializer.validated_data["scene_version"]

        try:
            with transaction.atomic():
                # The check and the write are one statement, so two saves at the
                # same moment can't both match the version.
                saved = Board.objects.filter(
                    id=board_id,
                    owner=request.user,
                    is_sample=False,
                    scene_version=version,
                ).update(
                    scene=serializer.validated_data["scene"],
                    scene_version=version + 1,
                    updated_at=timezone.now(),  # update() skips auto_now
                )
        except DataError as error:
            # Valid JSON that JSONB can't hold, such as the character \u0000.
            raise ValidationError({"scene": ["Contains text that can't be stored."]}) from error

        if not saved:
            get_editable_board(request, board_id)  # Raises if that was the reason.
            raise SceneConflict
        return Response({"scene_version": version + 1})


def get_document(board):
    document = Document.objects.filter(board=board).first()
    if document is None:
        raise NotFound("This board has no PDF.")
    return document


class BoardDocument(APIView):
    permission_classes = [IsAuthenticatedOrReadOnly]  # For the sample, as in BoardDetail.

    def get(self, request, board_id):
        board = get_board(request, board_id, Board.objects.defer("scene"))
        return Response(processing.current_state(get_document(board)))


class BoardProcess(APIView):
    permission_classes = [IsAuthenticated, MayUseAiOrReadOnly]

    def post(self, request, board_id):
        board = get_editable_board(request, board_id)
        document = get_document(board)
        try:
            processing.process(document, request.user)
        except processing.LimitReached as error:
            raise AiLimitReached(str(error)) from error

        # Read again: this attempt or another one may have changed it, and the board
        # may have been deleted during the call.
        return Response(processing.current_state(get_document(board)))


class BoardMap(APIView):
    permission_classes = [IsAuthenticatedOrReadOnly]  # For the sample, as in BoardDetail.

    def get(self, request, board_id):
        board = get_board(request, board_id, Board.objects.defer("scene"))
        document = get_document(board)
        if document.status != Document.Status.READY:
            raise MapNotReady

        # One query for each table, however many cards there are. Only the slides'
        # numbers are needed, and their text can be long.
        figures = Figure.objects.select_related("slide").defer("slide__text").order_by("id")
        cards = (
            document.cards.select_related("slide")
            .defer("slide__text")
            .prefetch_related(Prefetch("figures", figures))
            .order_by("order")
        )
        # In a fixed order, because the browser's layout depends on it.
        links = CardLink.objects.filter(from_card__document=document).order_by("id")
        weak_spots = document.weak_spots.order_by("id")
        return Response(
            {
                "cards": CardSerializer(cards, many=True).data,
                "links": CardLinkSerializer(links, many=True).data,
                "weak_spots": WeakSpotSerializer(weak_spots, many=True).data,
            }
        )


class BoardPdfUrl(APIView):
    permission_classes = [IsAuthenticatedOrReadOnly]  # For the sample, as in BoardDetail.

    def get(self, request, board_id):
        board = get_board(request, board_id, Board.objects.defer("scene"))
        return Response({"url": storage.pdf_url(get_document(board).storage_key)})


class BoardDiagram(APIView):
    """Saves nothing. The browser adds the diagram to the canvas, and autosave keeps it."""

    permission_classes = [IsAuthenticated, MayUseAiOrReadOnly]

    problems = {
        "ai_busy": "Google's AI is busy. Wait a few minutes, then try again.",
        "ai_timeout": "Google's AI took too long. Try again, or select fewer notes.",
    }

    def post(self, request, board_id):
        get_editable_board(request, board_id)
        serializer = DiagramRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            diagram = processing.make_diagram(request.user, **serializer.validated_data)
        except processing.LimitReached as error:
            raise AiLimitReached(str(error)) from error
        except GeminiError as error:
            logger.exception("Gemini failed for a diagram on board %s", board_id)
            raise DiagramFailed(self.problems.get(error.code)) from error
        except DiagramRejected as error:
            logger.exception("The diagram for board %s was rejected", board_id)
            raise DiagramFailed("The AI's answer couldn't be used. Try again.") from error
        return Response(diagram.model_dump())
