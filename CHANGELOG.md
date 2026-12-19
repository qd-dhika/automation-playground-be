# Changelog (back end)

The version is in `package.json` and shown by `GET /api/version`. A release is a git tag `vX.Y.Z` that matches it; the tag builds the image `ghcr.io/qd-dhika/automation-playground-be:X.Y.Z`.
Patch = fix, minor = new feature, major = a change that breaks existing scripts.

## 1.0.0
First numbered release.
- Shop API: auth, products with filters, cart, orders with shipping and invoice PDF, profile with avatar, admin.
- Swagger UI at `/api/docs/` and a Postman collection.
- Shared demo accounts, a read-only demo admin, request limits and a nightly reset.
- For CI: `GET /api/version`, and `POST /api/test/reset` when `ENABLE_TEST_API=true`.
