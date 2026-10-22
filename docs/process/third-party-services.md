---
description: "Outside services Speely uses: Porkbun (speely.app registrar, nameservers on Cloud DNS), GCP project speely, Resend mail (key resend-api-key), Typesafe Jev (key typesafe-api-key); keys only in Secret Manager."
---

# Third-party services

Speely depends on four outside services. Keys live only in Secret Manager, never
in git or in files. The full table, with limits and where each is managed, is in
`infra/README.md` under 외부 서비스.

- **Porkbun**: registrar for `speely.app`. Its nameservers are delegated to GCP
  Cloud DNS (`ns-cloud-e1..e4.googledomains.com`). No DNS records are kept at
  Porkbun.
- **Google Cloud**, project `speely` in `asia-northeast3`: everything else,
  through the Terraform in `infra/`.
- **Resend**: sign-up, verification and recovery mail from
  `noreply@speely.app`. The key is in Secret Manager `resend-api-key`. The user
  adds new versions through the GCP Console, since an interactive `read -rs`
  gets no stdin in an agent session. DKIM, SPF and the bounce MX are committed
  in `infra/` and published through Cloud DNS.
- **Typesafe** (`api.typesafe.ai`): Jev. The key is in Secret Manager
  `typesafe-api-key`. Never write its value into files or output.
