# ADR-0178 — A preview can serve the sandbox address from one small VM

Status: accepted
Date: 2026-12-23
Decided by: the implementing agent, on the Owner's request to lower the Agent Store's cloud cost
Amends: BYOC-P3-private-by-default (D-6) and ADR-0172, only in what may answer at the one address
Scope: `infra/terraform/gcp-cloudrun/sandbox-entry.tf`, `infra/terraform/gcp-cloudrun/network.tf`,
`packages/contracts/src/project-file-deploy.ts`

## Context

A Cloud Run sandbox reaches one private address, where a regional internal Application Load Balancer
sends four run routes to web and everything else to the gateway. Google bills that load balancer for
at least three proxy instances, about US$55 a month at US list price, with no traffic at all. On the
Agent Store's staging stack it was the largest single cost.

An internal passthrough load balancer cannot have Cloud Run behind it, and Google's own private
addresses serve every `run.app` service of every project, so neither can take its place.

## Decision

1. `gcp.sandboxEntry: vm` replaces the load balancer with one `e2-micro` running nginx, at the same
   reserved address. The default stays `load-balancer`.
2. The sandbox firewall does not change: one address, tcp 80.
3. nginx chooses between web and the gateway on the path exactly as the sandbox sent it, and forwards
   that same text, so a path cannot be judged as one route and served as another. A session id with a
   percent escape goes to the gateway, which has no such route.
4. The VM has no external IP, no NAT and no service account. Only the services subnet, the sandbox
   subnet and Google's health checkers can reach it, on tcp 80. It verifies the TLS certificate of
   the services it calls. The nginx image is pinned by digest.
5. It is refused with an adopted network, whose ranges the module does not know.

## Consequences

- There is no redundancy. While the VM is replaced or repaired, sandboxes reach neither the gateway
  nor web: runs in flight fail and new ones cannot start. Autohealing replaces it.
- Switching either way interrupts sandboxes until the address is handed over.
- nginx and the operating system are now this module's to keep current: the digest is bumped by hand,
  and Container-Optimized OS is taken from its stable family when the VM is created.

## Tests

`infra/terraform/gcp-cloudrun/tests/contracts.tftest.hcl`: no part of the load balancer is left, the
address and the sandbox firewall are the same, the VM has no external IP and no service account, and
the route pattern accepts the four routes and refuses traversal and escapes.
