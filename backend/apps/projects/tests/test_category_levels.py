from django.test import TestCase

from apps.projects.models import SelectionCategory
from apps.projects.serializers import SelectionCategorySerializer as Serializer


class CategoryLevelTests(TestCase):
    def make(self, key, parent=None):
        return SelectionCategory.objects.create(key=key, label=key, parent=parent, phase="internal")

    def test_category_with_children_can_move_but_not_into_itself(self):
        bathroom, tapware = self.make("bathroom"), self.make("tapware")
        mixers = self.make("mixers", tapware)
        move = Serializer(tapware, data={"parent": bathroom.pk}, partial=True)
        self.assertTrue(move.is_valid(), move.errors)
        move.save()
        mixers.refresh_from_db()
        self.assertEqual([c.key for c in mixers.lineage()], ["mixers", "tapware", "bathroom"])
        loop = Serializer(bathroom, data={"parent": mixers.pk}, partial=True)
        self.assertFalse(loop.is_valid())
