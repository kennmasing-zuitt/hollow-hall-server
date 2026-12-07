# Changelog

## [1.3.0](https://github.com/kennmasing-zuitt/hollow-hall-server/compare/v1.2.0...v1.3.0) (2026-12-07)


### Features

* **docker:** server image and GHCR publish (EBS-106) ([#35](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/35)) ([d8eb9f8](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/d8eb9f83da357076df381d3aea5cc75316ff4dd9))
* **holds:** defaults round: sign-in and enquiry limits, hold cap, cancel cutoff (EBS-105) ([#32](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/32)) ([ad1d3fd](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/ad1d3fda461826b7fb655af482b59184772fa928))

## [1.2.0](https://github.com/kennmasing-zuitt/hollow-hall-server/compare/v1.1.0...v1.2.0) (2026-12-07)


### Features

* **bookings:** customer and admin booking reads and CSV export (EBS-64) ([#27](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/27)) ([ef87c9e](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/ef87c9ec499dc739d40567a007974892a7f24325))
* **bookings:** customer whole-booking cancel (EBS-66) ([#28](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/28)) ([76cad4d](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/76cad4d79aef77e6df2a2c343e3b7734da61fca2))
* **events:** admin event cancel with refund fan-out (EBS-67) ([#29](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/29)) ([fbc9b63](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/fbc9b638476a098fa10226352915a7e0ed018649))
* **holds:** create, read, change and release holds (EBS-61) ([#19](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/19)) ([218753b](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/218753bac6797ffdc6b54fc60e554f9a518767ec))
* **holds:** hold expiry timer and durable recovery (EBS-62) ([#21](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/21)) ([3d0a046](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/3d0a046c3f6575ab567e9dc18ba8122cc16ed052))
* **payments:** Stripe test provider and proof (EBS-63) ([#26](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/26)) ([fc5edf9](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/fc5edf980f19d50c18a9841042a007e7a2a6839f))
* **payments:** test-provider payments and one booking confirmation (EBS-63) ([#23](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/23)) ([75c9d51](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/75c9d51a82e2dfa2d74ae1f91dbb5509954db491))
* **refunds:** refund state, provider reconcile and admin retry (EBS-65) ([#24](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/24)) ([8edc376](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/8edc3764a8a9245002e20383d651e093ba7f43e2))

## [1.1.0](https://github.com/kennmasing-zuitt/hollow-hall-server/compare/v1.0.0...v1.1.0) (2026-12-06)


### Features

* **account:** own profile and photo upload (EBS-57) ([#13](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/13)) ([1219eeb](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/1219eeb04a9c8406b702c34d4b9816763960a07f))
* **auth:** cookie sessions, CSRF and access checks (EBS-56) ([#8](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/8)) ([a1c32f4](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/a1c32f4a16bb543ba35e6700aecfe502413f8045))
* **auth:** password reset with one-time email link (EBS-73) ([#12](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/12)) ([a2c8b6e](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/a2c8b6e6ad8f5fbc6371e42f975ec5fdac7c27f5))
* **auth:** sign-in with password check and cookie session (EBS-51) ([#10](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/10)) ([cb6b5a0](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/cb6b5a00a52fb7e46163dfdadbaf7745909e0f8d))
* **auth:** user model, registration with names and email lookup (EBS-55) ([#9](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/9)) ([d4f281e](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/d4f281e3f2bab62925bcb59ceeef52881cdeb5a3))
* **bookings:** hold and booking persistence, snapshots and indexes (EBS-60) ([#16](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/16)) ([ce69f6f](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/ce69f6f3929a996bf46c786b21bb99d22741f24e))
* **core:** API versioning setup with v2 fallback (EBS-50) ([#3](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/3)) ([03b9080](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/03b90800f4ee0d3288dc016a313ded77510d1e03))
* **core:** safe logging with secret redaction (EBS-54) ([#4](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/4)) ([2c81f1f](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/2c81f1f10944de36d029919cb133235f778d3c24))
* **core:** transaction-ready database, migrate-mongo and test fixtures (EBS-53) ([#5](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/5)) ([b8375c3](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/b8375c335638ce3b043fa1c79cccb9ab5b83e8e4))
* **email:** email foundation with SMTP send helper and templates (EBS-72) ([#6](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/6)) ([5b14439](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/5b144398eca01eae19869002ac8ecbe52f7188a8))
* **enquiries:** admin reply by email with saved replies (EBS-70) ([#18](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/18)) ([a1c2cbe](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/a1c2cbe6a77c775def52ec2dde8c975aa11bdc8f))
* **enquiries:** Skybox enquiries and admin inbox/detail (EBS-68) ([#17](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/17)) ([84e55c9](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/84e55c97f31613b209ed1cf0cc8606ec22a5a31c))
* **events:** admin event editing and publishing (EBS-59) ([#15](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/15)) ([5ae5ed7](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/5ae5ed7ecabd5adfc99c39d822d7eeb942545c5b))
* **events:** event model and public discovery routes (EBS-58) ([#14](https://github.com/kennmasing-zuitt/hollow-hall-server/issues/14)) ([d079ac1](https://github.com/kennmasing-zuitt/hollow-hall-server/commit/d079ac1f93fd3aa0cef1a8f143a864caebc9091e))
