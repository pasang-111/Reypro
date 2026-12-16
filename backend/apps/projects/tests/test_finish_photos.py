"""Colour -> photo linking: photos tied to a real ColourFinish must be returned per finish (incl. SOF without a contract)."""
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from django.test import TestCase

from apps.projects.models import (
    CatalogProduct, CatalogProductImage, CatalogProductVariant, ColourFinish, ColourGroup,
)
from apps.projects.pricing import finish_image_urls
from apps.projects.pricing_bulk import PriceContext


class FinishPhotoTests(TestCase):
    def setUp(self):
        self.group = ColourGroup.objects.create(name="Benchtops")
        self.oak = ColourFinish.objects.create(group=self.group, name="Natural Oak", slug="natural-oak")
        self.black = ColourFinish.objects.create(group=self.group, name="Matte Black", slug="matte-black")
        self.product = CatalogProduct.objects.create(name="Tap", unit_price=0)
        for cf in (self.oak, self.black):
            CatalogProductVariant.objects.create(product=self.product, colour_finish=cf)
        self.im_oak = CatalogProductImage.objects.create(
            product=self.product, image_url="https://x.test/oak.jpg", colour_finish=self.oak, sort_order=0)
        # mis-typed legacy label: only the real link can match it
        self.im_black = CatalogProductImage.objects.create(
            product=self.product, image_url="https://x.test/black.jpg", colour_label="Mat blak",
            colour_finish=self.black, sort_order=1)

    def test_linked_photo_beats_label(self):
        imgs = list(self.product.gallery_images.all())
        self.assertEqual(finish_image_urls(imgs, self.black.id, "Matte Black"), ["https://x.test/black.jpg"])
        self.assertEqual(finish_image_urls(imgs, self.oak.id, "Natural Oak"), ["https://x.test/oak.jpg"])

    def test_fuzzy_label_still_works_for_untagged(self):
        legacy = CatalogProductImage(image_url="https://x.test/o.jpg", colour_label="Oak")
        self.assertEqual(finish_image_urls([legacy], None, "Natural Oak"), ["https://x.test/o.jpg"])

    def test_finishes_available_without_contract(self):
        ctx = PriceContext(project=None)  # no active contract
        ctx.preload([self.product])
        opts = ctx.catalogue_finishes(self.product)
        by_name = {o["name"]: o for o in opts}
        self.assertEqual(by_name["Matte Black"]["image_url"], "https://x.test/black.jpg")
        self.assertEqual(by_name["Natural Oak"]["image_url"], "https://x.test/oak.jpg")


class GallerySaveTests(TestCase):
    """Admin save path: photos are stored tied to the real finish, typed labels resolve to it."""

    def test_sync_gallery_links_finish_and_resolves_labels(self):
        from apps.projects.serializers import CatalogProductSerializer

        group = ColourGroup.objects.create(name="Doors")
        oak = ColourFinish.objects.create(group=group, name="White Oak", slug="white-oak")
        black = ColourFinish.objects.create(group=group, name="Black", slug="black")
        product = CatalogProduct.objects.create(name="Door", unit_price=0)
        ser = CatalogProductSerializer()
        ser._sync_gallery(product, [
            {"kind": "url", "payload": "https://x.test/a.jpg", "colour_label": "", "colour_finish_id": oak.id,
             "is_primary": True, "sort_order": 0},
            {"kind": "url", "payload": "https://x.test/b.jpg", "colour_label": "black", "colour_finish_id": None,
             "is_primary": False, "sort_order": 1},
            {"kind": "url", "payload": "https://x.test/c.jpg", "colour_label": "", "colour_finish_id": None,
             "is_primary": False, "sort_order": 2},
        ])
        a, b, c = list(product.gallery_images.order_by("sort_order"))
        self.assertEqual((a.colour_finish_id, a.colour_label), (oak.id, "White Oak"))
        self.assertEqual(b.colour_finish_id, black.id)   # typed label resolved to the real finish
        self.assertIsNone(c.colour_finish_id)            # untagged stays shared
