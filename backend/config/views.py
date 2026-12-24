from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    """Says the API is running. It skips the database so checks don't wake Neon."""
    return Response({"status": "ok"})
