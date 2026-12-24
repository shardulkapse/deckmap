from django.urls import path

from .views import BoardDetail, BoardDocument, BoardList, BoardProcess, BoardScene

urlpatterns = [
    path("boards", BoardList.as_view()),
    path("boards/<uuid:board_id>", BoardDetail.as_view()),
    path("boards/<uuid:board_id>/scene", BoardScene.as_view()),
    path("boards/<uuid:board_id>/document", BoardDocument.as_view()),
    path("boards/<uuid:board_id>/process", BoardProcess.as_view()),
]
