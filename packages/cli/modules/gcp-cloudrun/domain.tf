# A custom domain, only on request: an external HTTPS load balancer in front of web (serverless NEG,
# Google-managed certificate, HTTP to HTTPS redirect), optionally with Cloud Armor and IAP. Every
# resource here is gated on var.domain, so the default stack is unchanged.

locals {
  has_domain = var.domain != ""

  # With iap_pages_only, the paths programs call on web's host. A program cannot sign in to Google in
  # a browser: the project's apps (AW_URL), API keys, MCP and OAuth clients, and an identity
  # provider's callback would all be refused. Web authenticates every one of these itself.
  iap_open_paths = local.iap_enabled && var.iap_pages_only ? [
    "/api", "/api/*", "/mcp", "/mcp/*", "/.well-known/*", "/oauth/token", "/oauth/revoke",
  ] : []
}

# Cross-variable checks: variable validation cannot read another variable before Terraform 1.9.
resource "terraform_data" "domain_checks" {
  lifecycle {
    precondition {
      condition     = local.has_domain || (!var.iap && !var.armor)
      error_message = "iap and armor need a load balancer: set domain, or leave both false."
    }
    precondition {
      condition     = var.iap || !var.iap_pages_only
      error_message = "iap_pages_only says where iap applies: set iap, or leave it false."
    }
  }
}

resource "google_compute_global_address" "lb" {
  count      = local.has_domain ? 1 : 0
  name       = "${var.name}-lb"
  project    = var.project_id
  depends_on = [google_project_service.required]
}

resource "google_compute_region_network_endpoint_group" "web" {
  count                 = local.has_domain ? 1 : 0
  name                  = "${var.name}-web-neg"
  project               = var.project_id
  region                = var.region
  network_endpoint_type = "SERVERLESS"
  cloud_run {
    service = google_cloud_run_v2_service.web.name
  }
}

# Cloud Armor, minimal on purpose: the preconfigured OWASP SQL injection rule set, then allow
# everything else. Priority 1000 leaves room for operator rules before it; the default rule is
# always 2147483647.
#
# The rule skips requests that carry a body (POST, PUT, PATCH). Those bodies are what people write:
# chat messages, agent instructions, skills and uploaded files, where SQL is ordinary content, and
# the rule set refused such text when it mentioned SQL (the store's "sql" template seed in staging,
# a plain chat question about a query). The server never builds SQL from request text: values
# go to PostgreSQL as parameters, and the only names it splices in are validated identifiers from
# the app's own schema. Excluding just the body (`preconfigured_waf_config.exclusion.request_body`)
# would also keep those requests' URL and headers inspected, but needs provider 8.12; this module
# pins ~> 6.0. Requests without a body (GET, HEAD, DELETE, OPTIONS) stay fully inspected.
resource "google_compute_security_policy" "armor" {
  count   = local.has_domain && var.armor ? 1 : 0
  name    = "${var.name}-armor"
  project = var.project_id

  rule {
    action   = "deny(403)"
    priority = 1000
    match {
      expr {
        expression = "request.method != 'POST' && request.method != 'PUT' && request.method != 'PATCH' && evaluatePreconfiguredWaf('sqli-v33-stable', {'sensitivity': 1})"
      }
    }
    description = "OWASP: SQL injection, requests without a body"
  }

  rule {
    action   = "allow"
    priority = 2147483647
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    description = "Default allow"
  }
}

resource "google_compute_backend_service" "web" {
  count                 = local.has_domain ? 1 : 0
  name                  = "${var.name}-web"
  project               = var.project_id
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTPS"
  security_policy       = var.armor ? google_compute_security_policy.armor[0].id : null

  backend {
    group = google_compute_region_network_endpoint_group.web[0].id
  }

  # IAP sits on the load balancer backend only: the run.app URL stays outside IAP, so the gateway's
  # internal call to web (aw-control) needs no Google ID token.
  dynamic "iap" {
    for_each = local.iap_enabled ? [1] : []
    content {
      enabled = true
    }
  }
}

# The same web service without IAP, for local.iap_open_paths only. Cloud Armor still applies.
resource "google_compute_backend_service" "web_open" {
  count                 = length(local.iap_open_paths) > 0 ? 1 : 0
  name                  = "${var.name}-web-open"
  project               = var.project_id
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTPS"
  security_policy       = var.armor ? google_compute_security_policy.armor[0].id : null

  backend {
    group = google_compute_region_network_endpoint_group.web[0].id
  }
}

resource "google_compute_managed_ssl_certificate" "web" {
  count   = local.has_domain ? 1 : 0
  name    = "${var.name}-web"
  project = var.project_id
  managed {
    domains = [var.domain]
  }
}

resource "google_compute_url_map" "web" {
  count           = local.has_domain ? 1 : 0
  name            = "${var.name}-web"
  project         = var.project_id
  default_service = google_compute_backend_service.web[0].id

  # Web's own host, only when some of its paths stay outside IAP.
  dynamic "host_rule" {
    for_each = google_compute_backend_service.web_open
    content {
      hosts        = [var.domain]
      path_matcher = "web"
    }
  }

  dynamic "path_matcher" {
    for_each = google_compute_backend_service.web_open
    content {
      name            = "web"
      default_service = google_compute_backend_service.web[0].id
      path_rule {
        paths   = local.iap_open_paths
        service = path_matcher.value.id
      }
    }
  }

  # One host per app (apps.tf); anything else goes to web.
  dynamic "host_rule" {
    for_each = var.apps
    content {
      hosts        = [local.app_hosts[host_rule.key]]
      path_matcher = "app-${host_rule.key}"
    }
  }

  dynamic "path_matcher" {
    for_each = var.apps
    content {
      name            = "app-${path_matcher.key}"
      default_service = google_compute_backend_service.app[path_matcher.key].id
    }
  }
}

resource "google_compute_target_https_proxy" "web" {
  count   = local.has_domain ? 1 : 0
  name    = "${var.name}-web"
  project = var.project_id
  url_map = google_compute_url_map.web[0].id
  ssl_certificates = concat(
    [google_compute_managed_ssl_certificate.web[0].id],
    [for key, _ in var.apps : google_compute_managed_ssl_certificate.app[key].id],
  )
}

resource "google_compute_global_forwarding_rule" "https" {
  count                 = local.has_domain ? 1 : 0
  name                  = "${var.name}-https"
  project               = var.project_id
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.lb[0].id
  port_range            = "443"
  target                = google_compute_target_https_proxy.web[0].id
}

resource "google_compute_url_map" "redirect" {
  count   = local.has_domain ? 1 : 0
  name    = "${var.name}-redirect"
  project = var.project_id
  default_url_redirect {
    https_redirect = true
    strip_query    = false
  }
}

resource "google_compute_target_http_proxy" "redirect" {
  count   = local.has_domain ? 1 : 0
  name    = "${var.name}-redirect"
  project = var.project_id
  url_map = google_compute_url_map.redirect[0].id
}

resource "google_compute_global_forwarding_rule" "http" {
  count                 = local.has_domain ? 1 : 0
  name                  = "${var.name}-http"
  project               = var.project_id
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.lb[0].id
  port_range            = "80"
  target                = google_compute_target_http_proxy.redirect[0].id
}
