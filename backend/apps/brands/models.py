"""
CompanyBrand — multi-tenant brand identity for ReyHomes / Sandstone (and future brands).
"""
from django.db import models
from django.utils.text import slugify


class CompanyBrand(models.Model):
    """Brand tenancy: logos, colours, contact details used across UI, PDFs, emails."""

    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=60, unique=True, help_text="e.g. reyhomes, sandstone")
    primary_color = models.CharField(max_length=7, default="#1A1A1A", help_text="Hex e.g. #1A1A1A")
    secondary_color = models.CharField(max_length=7, default="#D4AF37")
    accent_color = models.CharField(max_length=7, default="#FDFBF5")
    logo = models.ImageField(upload_to="brands/logos/", blank=True, null=True)
    logo_url = models.URLField(max_length=500, blank=True, default="")
    dark_logo = models.ImageField(upload_to="brands/logos/", blank=True, null=True)
    dark_logo_url = models.URLField(max_length=500, blank=True, default="")
    abn_or_license = models.CharField(max_length=80, blank=True, default="")
    support_email = models.EmailField(blank=True, default="")
    website_url = models.URLField(blank=True, default="")
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "name"]
        verbose_name = "Company Brand"
        verbose_name_plural = "Company Brands"

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name)
        super().save(*args, **kwargs)

    @property
    def theme_tokens(self) -> dict:
        return {
            "primary": self.primary_color,
            "secondary": self.secondary_color,
            "accent": self.accent_color,
            "logo": self.logo_url or (self.logo.url if self.logo else ""),
            "dark_logo": self.dark_logo_url or (self.dark_logo.url if self.dark_logo else ""),
        }
