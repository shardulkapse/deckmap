from django.core.exceptions import RequestDataTooBig
from django.db import DataError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import (
    APIException,
    NotAuthenticated,
    NotFound,
    PermissionDenied,
    ValidationError,
)
from rest_framework.permissions import IsAuthenticatedOrReadOnly
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Board
from .serializers import BoardSerializer, BoardSummarySerializer, SceneSerializer


class SceneConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "This board has newer changes. Reload it before saving."
    default_code = "scene_conflict"


class SceneTooLarge(APIException):
    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_detail = "This board is too large to save."
    default_code = "scene_too_large"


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
    def get(self, request):
        boards = (
            Board.objects.filter(owner=request.user, is_sample=False)
            .defer("scene")
            .order_by("-updated_at")
        )
        return Response(BoardSummarySerializer(boards, many=True).data)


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
        get_editable_board(request, board_id).delete()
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
