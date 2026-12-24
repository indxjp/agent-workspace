# ── The sandboxes' one address, served by a small VM (ADR-0178) ───────────────────────────────────
# With sandbox_entry = "vm" one e2-micro running nginx answers at google_compute_address.gateway_internal
# instead of the internal Application Load Balancer in network.tf, which is billed for three proxy
# instances even when idle. The sandbox firewall is the same rule set on the same address, and the
# routes are the same: the four run routes go to web, everything else to the gateway.
#
# One VM, in whichever zone of the region has room for it: while it is replaced or repaired, sandboxes reach neither the gateway nor web.
#
# The VM has no external IP and no service account, so it holds no credential for any Google API. It
# pulls the image and reaches Cloud Run through Private Google Access on the services subnet.

locals {
  sandbox_entry_vm     = var.sandbox_entry == "vm"
  sandbox_entry_image  = "mirror.gcr.io/library/nginx:stable-bookworm@sha256:552e7481ca93ffccd046aa658dbbed22caefbc09c66fa7cd247cbb90b8a5c609"
  sandbox_entry_probe  = "/.sandbox-entry/healthz"
  gateway_run_app_host = "${local.gateway_service_name}-${data.google_project.current.number}.${var.region}.run.app"
  # One path segment that is a session id: no slash, no percent escape and no leading dot, so no
  # request can match here and mean another path to web.
  sandbox_entry_web_routes = join("|", [
    for template in local.sandbox_web_route_templates : replace(template, "*", "[A-Za-z0-9_-][A-Za-z0-9._~:-]*")
  ])
  # The host is chosen from $request_uri, the path exactly as the sandbox sent it, and proxy_pass
  # without a URI sends that same text on. Matching nginx's normalised path instead would let a
  # path with /../ in it be judged as one route and served as another.
  sandbox_entry_nginx = <<-NGINX
    worker_processes 1;
    error_log /dev/stderr warn;
    pid /tmp/nginx.pid;
    events { worker_connections 4096; }
    http {
      access_log off;
      server_tokens off;
      resolver 169.254.169.254 valid=60s ipv6=off;
      large_client_header_buffers 4 32k;
      map $request_uri $run_host {
        default "${local.gateway_run_app_host}";
        "~^(${local.sandbox_entry_web_routes})(\?.*)?$" "${trimprefix(local.run_app_origin, "https://")}";
      }
      server {
        listen 80;
        client_max_body_size 0;
        location = ${local.sandbox_entry_probe} { return 200; }
        location / {
          proxy_pass https://$run_host;
          proxy_http_version 1.1;
          proxy_set_header Host $run_host;
          proxy_set_header Connection "";
          proxy_ssl_server_name on;
          proxy_ssl_name $run_host;
          proxy_ssl_verify on;
          proxy_ssl_verify_depth 4;
          proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
          proxy_buffering off;
          proxy_request_buffering off;
          proxy_read_timeout 3600s;
          proxy_send_timeout 3600s;
        }
      }
    }
  NGINX
  # Container-Optimized OS drops inbound connections except SSH, so the unit opens port 80 itself;
  # see sandbox-internet.tf for the other constraints of that image.
  sandbox_entry_unit = <<-UNIT
    [Unit]
    Description=Agent Workspace sandbox entry
    Requires=docker.service
    After=docker.service network-online.target
    Wants=network-online.target
    StartLimitIntervalSec=0

    [Service]
    ExecStartPre=/bin/bash -c 'iptables -w -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || iptables -w -A INPUT -p tcp --dport 80 -j ACCEPT'
    ExecStartPre=-/usr/bin/docker rm -f sandbox-entry
    ExecStart=/usr/bin/docker run --rm --name sandbox-entry --network host --read-only --tmpfs /tmp --tmpfs /var/cache/nginx --cap-drop ALL --cap-add NET_BIND_SERVICE --cap-add SETUID --cap-add SETGID --cap-add CHOWN --security-opt no-new-privileges -v /etc/aw-entry/nginx.conf:/etc/nginx/nginx.conf:ro --entrypoint nginx ${local.sandbox_entry_image} -g "daemon off;"
    ExecStop=/usr/bin/docker stop sandbox-entry
    Restart=always
    RestartSec=5

    [Install]
    WantedBy=multi-user.target
  UNIT
  sandbox_entry_cloud_init = join("\n", [
    "#cloud-config",
    "write_files:",
    "  - path: /etc/aw-entry/nginx.conf",
    "    permissions: \"0644\"",
    "    owner: root",
    "    encoding: b64",
    "    content: ${base64encode(local.sandbox_entry_nginx)}",
    "  - path: /etc/systemd/system/aw-sandbox-entry.service",
    "    permissions: \"0644\"",
    "    owner: root",
    "    encoding: b64",
    "    content: ${base64encode(local.sandbox_entry_unit)}",
    "runcmd:",
    "  - systemctl daemon-reload",
    "  - systemctl start --no-block aw-sandbox-entry.service",
    "",
  ])
}

resource "google_compute_instance_template" "sandbox_entry" {
  count        = local.sandbox_entry_vm ? 1 : 0
  name_prefix  = "${var.name}-entry-"
  project      = var.project_id
  region       = var.region
  machine_type = "e2-micro"
  tags         = ["aw-sandbox-entry"]
  labels       = local.common_labels

  disk {
    source_image = "cos-cloud/cos-stable"
    disk_type    = "pd-standard"
    boot         = true
    auto_delete  = true
  }

  network_interface {
    subnetwork = local.services_subnet_id
    network_ip = google_compute_address.gateway_internal.address
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
    serial-port-enable     = "FALSE"
    user-data              = local.sandbox_entry_cloud_init
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "google_compute_health_check" "sandbox_entry" {
  count               = local.sandbox_entry_vm ? 1 : 0
  name                = "${var.name}-sandbox-entry"
  project             = var.project_id
  check_interval_sec  = 10
  timeout_sec         = 5
  healthy_threshold   = 2
  unhealthy_threshold = 3
  http_health_check {
    port         = 80
    request_path = local.sandbox_entry_probe
  }
  depends_on = [google_project_service.required]
}

# One VM on the fixed address, so a second cannot exist beside it: no surge, one unavailable. When a
# stack switches from the load balancer, the group retries until the forwarding rule frees the address.
# The group is regional with the ANY shape, so a zone that is out of e2-micro capacity
# (ZONE_RESOURCE_POOL_EXHAUSTED) does not leave the sandboxes without an entry. A regional group
# requires max_unavailable to be 0 or at least its number of zones; with one VM, 3 means one.
resource "google_compute_region_instance_group_manager" "sandbox_entry" {
  count                            = local.sandbox_entry_vm ? 1 : 0
  name                             = "${var.name}-sandbox-entry"
  project                          = var.project_id
  region                           = var.region
  base_instance_name               = "${var.name}-entry"
  target_size                      = 1
  distribution_policy_target_shape = "ANY"

  version {
    instance_template = google_compute_instance_template.sandbox_entry[0].id
  }

  auto_healing_policies {
    health_check      = google_compute_health_check.sandbox_entry[0].id
    initial_delay_sec = 300
  }

  update_policy {
    type                         = "PROACTIVE"
    minimal_action               = "REPLACE"
    instance_redistribution_type = "NONE"
    max_surge_fixed              = 0
    max_unavailable_fixed        = 3
  }
}

# The network has no other ingress rule for this tag, so only the two subnets that hold the services
# and the sandboxes, and Google's health checkers, can open a connection to the VM.
resource "google_compute_firewall" "sandbox_entry_ingress" {
  count       = local.sandbox_entry_vm ? 1 : 0
  name        = "${var.name}-sandbox-entry-ingress"
  project     = local.network_project
  network     = local.network_id
  direction   = "INGRESS"
  target_tags = ["aw-sandbox-entry"]
  source_ranges = concat(
    google_compute_subnetwork.services[*].ip_cidr_range,
    google_compute_subnetwork.sandbox[*].ip_cidr_range,
    local.health_check_ranges,
  )
  allow {
    protocol = "tcp"
    ports    = ["80"]
  }
  depends_on = [google_project_service.required]
}
