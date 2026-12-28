class ClientCartAddView(APIView):
    """One-click add.

    Quiet: no office email. Email only on checkout / stage submit.
    Returns a light payload by default; pass ?full=1 for the full cart.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)
        if not isinstance(request.data, dict) or not (
            request.data.get("catalog_product") or request.data.get("catalog_product_id")
        ):
            return Response({"detail": "catalog_product is required."}, status=status.HTTP_400_BAD_REQUEST)

        open_lines = SelectionCategoryItem.objects.filter(
            project=project, selection_status__in=CART_STATUSES
        )
        before = dict(open_lines.values_list("id", "name"))
        view = ClientProjectSelectionsView()
        view.request = request
        try:
            with transaction.atomic():
                item = view._create_item(project, dict(request.data))
        except SubcategoryLocked as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        except UnavailableForPackage as exc:
            return Response({"detail": str(exc)}, status=422)
        except ProductNotAvailable as exc:
            code = 403 if isinstance(exc, (ContractRequired, PhaseClosed)) else 422
            return Response({"detail": str(exc)}, status=code)
        if item is None:
            return Response({"detail": "Could not add this product."}, status=status.HTTP_400_BAD_REQUEST)

        after = set(open_lines.all().values_list("id", flat=True))
        replaced = [name for iid, name in before.items() if iid not in after]

        want_full = str(request.query_params.get("full") or "").lower() in ("1", "true", "yes")

        row = SelectionCategoryItemSerializer(item, context={"request": request}).data
        unit = _d(item.unit_price)
        state = (item.price_state or "").lower()
        if item.unit_price is None:
            state = "quote"
        elif state not in ("included", "upgrade"):
            state = "upgrade" if unit > 0 else "included"
        row = dict(row)
        row["state"] = state
        row["line_total"] = float(unit * _d(item.quantity)) if state == "upgrade" else 0.0
        row["colour_swatch"] = item.colour_finish.swatch if item.colour_finish_id else ""
        row["is_quote"] = bool(item.is_custom_item)

        # NO email_utils here — selection is draft only
        body = {"added": row, "replaced": replaced}
        if want_full:
            body["cart"] = build_cart(project, request)
        return Response(body, status=status.HTTP_201_CREATED)


class ClientCartCheckoutView(APIView):
    """Submit every open phase. Emails ONCE for the whole submit."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        from apps.projects.selection_lifecycle import submit_phase

        project = _get_client_project(request.user, pk)
        if not project:
            return Response({"detail": "Project not found."}, status=status.HTTP_404_NOT_FOUND)
        _release_reopened_approvals(project)
        wanted = request.data.get("phases") if isinstance(request.data, dict) else None
        cart = build_cart(project, request)
        submitted, errors = [], []
        for p in cart["phases"]:
            ph = p["phase"]
            if wanted and ph not in wanted:
                continue
            if p["needs_colour"]:
                names = ", ".join(c["group_name"] for c in p["needs_colour"])
                errors.append({
                    "phase": ph,
                    "detail": f"Pick your colour first: {names}.",
                    "fix": "/client/colours",
                })
                continue
            reason = _closed_phase_reason(project, ph)
            if reason:
                errors.append({"phase": ph, "detail": reason})
                continue
            try:
                # send_email=False → no mail per phase
                run = submit_phase(project, ph, actor=request.user, send_email=False)
            except ValueError as exc:
                errors.append({"phase": ph, "detail": str(exc)})
                continue
            submitted.append({
                "phase": ph,
                "status": run.status,
                "has_upgrades": run.has_upgrades,
                "skip_invoice": run.skip_invoice,
            })

        # ONE email for the whole submit
        if submitted:
            email_utils.notify_selections_submitted(
                project, [s["phase"] for s in submitted], actor=request.user
            )

        body = {
            "submitted": submitted,
            "errors": errors,
            "cart": build_cart(project, request),
        }
        if not submitted:
            body["detail"] = (
                " ".join(e["detail"] for e in errors) or "There is nothing new to submit."
            )
        return Response(
            body,
            status=status.HTTP_200_OK if submitted else status.HTTP_400_BAD_REQUEST,
        )
