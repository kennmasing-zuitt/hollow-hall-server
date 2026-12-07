# Hollow Hall server feature map

One file per API feature: what it is, how a client reaches it, how to drive it with `npm run verify`, and what proves it works. Agents read this before verifying a change. Keep it current: a ticket that adds, moves or removes a route updates this table and the feature file, and adds a step to a flow in `scripts/verify/project.mjs`. `npm run verify -- map-check` fails when a mounted route is missing here or from every flow, when a row names a route the app does not mount, or when a feature file is missing a section.

Routes are `METHOD path` as the product app mounts them (map-check reads them from the source). The `_example` template is not mounted; its tests mount it themselves.

| Route                                      | Feature                                                          | Tickets        |
| ------------------------------------------ | ---------------------------------------------------------------- | -------------- |
| `GET /health`                              | [Health check](health.md)                                        | EBS-52         |
| `POST /api/v1/auth/lookup`                 | [Email lookup](auth-lookup.md)                                   | EBS-55         |
| `POST /api/v1/auth/register`               | [Registration](auth-register.md)                                 | EBS-52, EBS-55 |
| `POST /api/v1/auth/sign-in`                | [Sign-in](auth-sign-in.md)                                       | EBS-51         |
| `POST /api/v1/auth/forgot-password`        | [Password reset](auth-password-reset.md)                         | EBS-73         |
| `POST /api/v1/auth/reset-password`         | [Password reset](auth-password-reset.md)                         | EBS-73         |
| `POST /api/v2/auth/lookup`                 | [API versioning](api-versioning.md)                              | EBS-55         |
| `POST /api/v2/auth/register`               | [API versioning](api-versioning.md)                              | EBS-50         |
| `POST /api/v2/auth/sign-in`                | [API versioning](api-versioning.md)                              | EBS-51         |
| `POST /api/v2/auth/forgot-password`        | [API versioning](api-versioning.md)                              | EBS-73         |
| `POST /api/v2/auth/reset-password`         | [API versioning](api-versioning.md)                              | EBS-73         |
| `GET /api/v1/account/profile`              | [Own profile and photo](account-profile.md)                      | EBS-57         |
| `PATCH /api/v1/account/profile`            | [Own profile and photo](account-profile.md)                      | EBS-57         |
| `POST /api/v1/account/profile/photo`       | [Own profile and photo](account-profile.md)                      | EBS-57         |
| `GET /api/v1/events`                       | [Public events: model and discovery](events-public.md)           | EBS-58         |
| `GET /api/v1/events/search`                | [Public events: model and discovery](events-public.md)           | EBS-58         |
| `GET /api/v1/events/pick`                  | [Public events: model and discovery](events-public.md)           | EBS-58         |
| `GET /api/v1/events/:id`                   | [Public events: model and discovery](events-public.md)           | EBS-58         |
| `GET /api/v2/events`                       | [API versioning](api-versioning.md)                              | EBS-58         |
| `GET /api/v2/events/search`                | [API versioning](api-versioning.md)                              | EBS-58         |
| `GET /api/v2/events/pick`                  | [API versioning](api-versioning.md)                              | EBS-58         |
| `GET /api/v2/events/:id`                   | [API versioning](api-versioning.md)                              | EBS-58         |
| `GET /api/v1/admin/events`                 | [Admin: event editing and publishing](admin-events.md)           | EBS-59         |
| `POST /api/v1/admin/events`                | [Admin: event editing and publishing](admin-events.md)           | EBS-59         |
| `GET /api/v1/admin/events/pick`            | [Admin: event editing and publishing](admin-events.md)           | EBS-59         |
| `GET /api/v1/admin/events/:id`             | [Admin: event editing and publishing](admin-events.md)           | EBS-59         |
| `PATCH /api/v1/admin/events/:id`           | [Admin: event editing and publishing](admin-events.md)           | EBS-59         |
| `POST /api/v1/admin/events/:id/publish`    | [Admin: event editing and publishing](admin-events.md)           | EBS-59         |
| `POST /api/v1/admin/events/:id/cancel`     | [Admin: event cancel and refunds](admin-events-cancel.md)        | EBS-67         |
| `GET /api/v2/admin/events`                 | [API versioning](api-versioning.md)                              | EBS-59         |
| `POST /api/v2/admin/events`                | [API versioning](api-versioning.md)                              | EBS-59         |
| `GET /api/v2/admin/events/pick`            | [API versioning](api-versioning.md)                              | EBS-59         |
| `GET /api/v2/admin/events/:id`             | [API versioning](api-versioning.md)                              | EBS-59         |
| `PATCH /api/v2/admin/events/:id`           | [API versioning](api-versioning.md)                              | EBS-59         |
| `POST /api/v2/admin/events/:id/publish`    | [API versioning](api-versioning.md)                              | EBS-59         |
| `POST /api/v2/admin/events/:id/cancel`     | [API versioning](api-versioning.md)                              | EBS-67         |
| `POST /api/v1/enquiries`                   | [Skybox enquiries](skybox-enquiry.md)                            | EBS-68         |
| `GET /api/v1/admin/enquiries`              | [Admin: enquiry inbox and detail](admin-enquiries.md)            | EBS-68         |
| `GET /api/v1/admin/enquiries/:id`          | [Admin: enquiry inbox and detail](admin-enquiries.md)            | EBS-68         |
| `POST /api/v1/admin/enquiries/:id/replies` | [Admin: enquiry reply e-mail](admin-enquiry-reply.md)            | EBS-70         |
| `POST /api/v2/enquiries`                   | [API versioning](api-versioning.md)                              | EBS-68         |
| `GET /api/v2/admin/enquiries`              | [API versioning](api-versioning.md)                              | EBS-68         |
| `GET /api/v2/admin/enquiries/:id`          | [API versioning](api-versioning.md)                              | EBS-68         |
| `POST /api/v2/admin/enquiries/:id/replies` | [API versioning](api-versioning.md)                              | EBS-70         |
| `POST /api/v1/holds`                       | [Holds: create, read, change, release](holds.md)                 | EBS-61         |
| `GET /api/v1/holds/:id`                    | [Holds: create, read, change, release](holds.md)                 | EBS-61         |
| `PUT /api/v1/holds/:id`                    | [Holds: create, read, change, release](holds.md)                 | EBS-61         |
| `DELETE /api/v1/holds/:id`                 | [Holds: create, read, change, release](holds.md)                 | EBS-61         |
| `POST /api/v2/holds`                       | [API versioning](api-versioning.md)                              | EBS-61         |
| `GET /api/v2/holds/:id`                    | [API versioning](api-versioning.md)                              | EBS-61         |
| `PUT /api/v2/holds/:id`                    | [API versioning](api-versioning.md)                              | EBS-61         |
| `DELETE /api/v2/holds/:id`                 | [API versioning](api-versioning.md)                              | EBS-61         |
| `GET /api/v1/holds/:id/payment-options`    | [Payments: options, start, settle](payments.md)                  | EBS-63         |
| `POST /api/v1/holds/:id/payments`          | [Payments: options, start, settle](payments.md)                  | EBS-63         |
| `GET /api/v1/payments/:id`                 | [Payments: options, start, settle](payments.md)                  | EBS-63         |
| `GET /api/v1/admin/refunds`                | [Admin: refunds and retry](admin-refunds.md)                     | EBS-65         |
| `POST /api/v1/admin/refunds/:id/retry`     | [Admin: refunds and retry](admin-refunds.md)                     | EBS-65         |
| `GET /api/v2/bookings`                     | [API versioning](api-versioning.md)                              | EBS-64         |
| `GET /api/v2/bookings/:id`                 | [API versioning](api-versioning.md)                              | EBS-64         |
| `POST /api/v2/bookings/:id/cancel`         | [API versioning](api-versioning.md)                              | EBS-66         |
| `GET /api/v2/admin/bookings`               | [API versioning](api-versioning.md)                              | EBS-64         |
| `GET /api/v2/admin/bookings/export`        | [API versioning](api-versioning.md)                              | EBS-64         |
| `GET /api/v2/admin/bookings/:id`           | [API versioning](api-versioning.md)                              | EBS-64         |
| `GET /api/v2/holds/:id/payment-options`    | [API versioning](api-versioning.md)                              | EBS-63         |
| `POST /api/v2/holds/:id/payments`          | [API versioning](api-versioning.md)                              | EBS-63         |
| `GET /api/v2/payments/:id`                 | [API versioning](api-versioning.md)                              | EBS-63         |
| `GET /api/v2/admin/refunds`                | [API versioning](api-versioning.md)                              | EBS-65         |
| `POST /api/v2/admin/refunds/:id/retry`     | [API versioning](api-versioning.md)                              | EBS-65         |
| `GET /api/v1/bookings`                     | [Bookings: my list and my booking](bookings-reads.md)            | EBS-64         |
| `GET /api/v1/bookings/:id`                 | [Bookings: my list and my booking](bookings-reads.md)            | EBS-64         |
| `POST /api/v1/bookings/:id/cancel`         | [Bookings: customer cancel](bookings-cancel.md)                  | EBS-66         |
| `GET /api/v1/admin/bookings`               | [Admin: bookings list, detail and CSV export](admin-bookings.md) | EBS-64         |
| `GET /api/v1/admin/bookings/export`        | [Admin: bookings list, detail and CSV export](admin-bookings.md) | EBS-64         |
| `GET /api/v1/admin/bookings/:id`           | [Admin: bookings list, detail and CSV export](admin-bookings.md) | EBS-64         |
| `GET /api/v1/auth/csrf`                    | [Cookie session and CSRF](auth-session.md)                       | EBS-56         |
| `GET /api/v1/auth/me`                      | [Cookie session and CSRF](auth-session.md)                       | EBS-56         |
| `POST /api/v1/auth/sign-out`               | [Cookie session and CSRF](auth-session.md)                       | EBS-56         |
| `GET /api/v2/auth/csrf`                    | [API versioning](api-versioning.md)                              | EBS-56         |
| `GET /api/v2/auth/me`                      | [API versioning](api-versioning.md)                              | EBS-56         |
| `POST /api/v2/auth/sign-out`               | [API versioning](api-versioning.md)                              | EBS-56         |
| `GET /api/v2/account/profile`              | [API versioning](api-versioning.md)                              | EBS-57         |
| `PATCH /api/v2/account/profile`            | [API versioning](api-versioning.md)                              | EBS-57         |
| `POST /api/v2/account/profile/photo`       | [API versioning](api-versioning.md)                              | EBS-57         |

Every POST, PUT, PATCH and DELETE under `/api` needs the `X-CSRF-Token` header ([Cookie session and CSRF](auth-session.md), EBS-56). `npm run verify -- api` fetches the token for you.

Not a route: [Database readiness, migrations and test database](database.md) (EBS-53). `up` runs the migrations, `doctor` checks them, and `down` shows the close order in the server log.

Not a route: [Hold expiry: timer, request-time expiry and retention](hold-expiry.md) (EBS-62). The in-process timer that ends overdue holds and returns their tickets, the 30-day TTL, and the checkout deadline rule.

Not a route: [Holds and bookings: persistence, snapshots and indexes](bookings-holds-persistence.md) (EBS-60). The models, reference counters, stock moves and indexes that the hold, payment and booking routes build on.

Not a route: [Email foundation](email.md) (EBS-72). The one helper for the three product emails, tested against an in-process mail catcher.

Removed in EBS-52: `GET /api/v1/users` and the `_example` routes. `flow smoke` checks that both give 404. Error shapes shared by every route are in [Errors](errors.md). What the server may write to its log (request line, redaction, the `captureLogs` release gate) is in [Safe logging](logging.md). How `/api/v1` and `/api/v2` are mounted is in [API versioning](api-versioning.md): every `/api/v1` route has a `/api/v2` twin until a module gets its own v2 router, and map-check lists both.

Not a route: [Cross-module contracts, security and concurrency](cross-module.md) (EBS-69). How the 41 pairs are compared with the Confluence page, and which test file or flow proves each acceptance criterion (`flow contract`, `contract-check`, `src/tests/integration/`).
