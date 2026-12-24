from django.urls import path

from .views import BoardDetail, BoardList, BoardScene

urlpatterns = [
    path("boards", BoardList.as_view()),
    path("boards/<uuid:board_id>", BoardDetail.as_view()),
    path("boards/<uuid:board_id>/scene", BoardScene.as_view()),
]
