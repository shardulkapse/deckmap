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


class NoteSerializer(serializers.Serializer):
    id = serializers.CharField(max_length=20)
    text = serializers.CharField(max_length=1000)


class ArrowSerializer(serializers.Serializer):
    from_note = serializers.CharField(max_length=20)
    to_note = serializers.CharField(max_length=20)
    label = serializers.CharField(max_length=200, allow_blank=True)


class DiagramRequestSerializer(serializers.Serializer):
    """The selected notes, and the arrows between them. The IDs only last one request."""

    notes = NoteSerializer(many=True, min_length=2, max_length=30)
    arrows = ArrowSerializer(many=True, max_length=60)

    def validate(self, data):
        ids = {note["id"] for note in data["notes"]}
        if len(ids) < len(data["notes"]):
            raise serializers.ValidationError({"notes": ["Two notes have the same ID."]})
        if any({arrow["from_note"], arrow["to_note"]} - ids for arrow in data["arrows"]):
            raise serializers.ValidationError({"arrows": ["An arrow's note is missing."]})
        return data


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
