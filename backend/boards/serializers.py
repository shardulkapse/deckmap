from rest_framework import serializers

from .models import Board, Card, CardLink, Figure, WeakSpot


class BoardSummarySerializer(serializers.ModelSerializer):
    """Has no scene, which can be megabytes. Title is the only field a client can set."""

    class Meta:
        model = Board
        fields = ["id", "title", "created_at", "updated_at"]


class BoardSerializer(serializers.ModelSerializer):
    class Meta:
        model = Board
        fields = [*BoardSummarySerializer.Meta.fields, "is_sample", "scene", "scene_version"]


class SceneSerializer(serializers.Serializer):
    scene = serializers.JSONField()
    scene_version = serializers.IntegerField(min_value=0)

    def validate_scene(self, scene):
        # Goes no deeper: Excalidraw owns the element format and may change it.
        if not isinstance(scene, dict) or not isinstance(scene.get("elements"), list):
            raise serializers.ValidationError("Must be an object with a list of elements.")
        return scene


class FigureSerializer(serializers.ModelSerializer):
    slide = serializers.IntegerField(source="slide.number")

    class Meta:
        model = Figure
        fields = ["id", "slide", "label", "value", "confirmed"]


class CardSerializer(serializers.ModelSerializer):
    slide = serializers.IntegerField(source="slide.number")
    figures = FigureSerializer(many=True)

    class Meta:
        model = Card
        fields = ["id", "slide", "title", "explanation", "figures"]


class CardLinkSerializer(serializers.ModelSerializer):
    class Meta:
        model = CardLink
        fields = ["id", "from_card", "to_card", "label"]


class WeakSpotSerializer(serializers.ModelSerializer):
    class Meta:
        model = WeakSpot
        fields = ["id", "kind", "card", "figure_a", "figure_b", "explanation"]
