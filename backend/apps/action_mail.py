"""Login-credential and project-assignment emails for accounts made in the admin portal."""
from __future__ import annotations

from django.utils.crypto import get_random_string

from apps.core import email_utils

# No look-alike characters (0/O, 1/l/I), since people type this from an email
_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789"


def temp_password() -> str:
    return get_random_string(12, _ALPHABET)


def send_credentials(user, password: str, project=None):
    details = [f"Login email: {user.email}", f"Password: {password}"]
    if project is not None:
        details.insert(0, f"Project: {email_utils._project_label(project)}")
    email_utils.send_action_email(
        to_email=user.email,
        subject="Your ReyPro login details",
        greeting_name=user.first_name or "",
        intro="An account has been set up for you. Use these details to sign in.",
        details=details,
        cta_label="Sign in",
        cta_path="/login",
        project=project,
        footer_note="Please change this password after signing in, using 'Forgot password' on the login page.",
    )


def send_project_assigned(user, project, role: str):
    # An account that never got a password receives one now
    if not user.has_usable_password():
        password = temp_password()
        user.set_password(password)
        user.save(update_fields=["password"])
        send_credentials(user, password, project=project)
        return
    is_client = role == "client"
    email_utils.send_action_email(
        to_email=user.email,
        subject=f"[{email_utils._brand_name(project)}] Project assigned: {email_utils._project_label(project)}",
        greeting_name=user.first_name or "",
        intro=f"You have been assigned to {email_utils._project_label(project)} as {role}.",
        details=[f"Project: {email_utils._project_label(project)}", f"Login email: {user.email}"],
        cta_label="Open portal",
        cta_path="/login" if is_client else "/admin/project",
        project=project,
    )
