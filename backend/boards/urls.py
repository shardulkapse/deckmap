from django.urls import path

from .views import (
    BoardDetail,
    BoardDiagram,
    BoardDocument,
    BoardList,
    BoardMap,
    BoardPdfUrl,
    BoardProcess,
    BoardScene,
    SampleBoard,
)

urlpatterns = [
    path("sample", SampleBoard.as_view()),
    path("boards", BoardList.as_view()),
    path("boards/<uuid:board_id>", BoardDetail.as_view()),
    path("boards/<uuid:board_id>/scene", BoardScene.as_view()),
    path("boards/<uuid:board_id>/document", BoardDocument.as_view()),
    path("boards/<uuid:board_id>/process", BoardProcess.as_view()),
    path("boards/<uuid:board_id>/map", BoardMap.as_view()),
    path("boards/<uuid:board_id>/pdf-url", BoardPdfUrl.as_view()),
    path("boards/<uuid:board_id>/diagram", BoardDiagram.as_view()),
]
