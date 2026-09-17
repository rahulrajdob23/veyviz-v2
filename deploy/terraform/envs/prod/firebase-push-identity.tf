# Firebase and the phone-push identity, adopted - never recreated.
#
# What this file declares already EXISTS and is in use. Measured live on
# 2026-08-14 as staging-admin-55@veyviz-staging.iam.gserviceaccount.com:
#
#   google_firebase_project        projects/veyviz-staging, state ACTIVE
#   google_firebase_android_app    ai.veyviz.mobile.v1, "Veyviz Mobile (staging)"
#   google_service_account         eas-fcm-push@veyviz-staging.iam.gserviceaccount.com,
#                                  display name "EAS FCM push sender"
#   google_project_iam_member      roles/firebasecloudmessaging.admin on that account
#
# Every one of them was created by hand and declared nowhere, so a rebuild of
# veyviz-staging from the committed repository alone produced no push at all.
# That is what the import blocks below fix. See section 1 of
# docs/operations/out-of-band-infrastructure-record.md.
#
# THE DOWNLOADED KEY IS DELIBERATELY NOT DECLARED HERE, AND MUST NOT BE ADDED.
# google_service_account_key writes the private key into Terraform state, and
# state is a GCS object whose read audience is wider than the key's. The key
# stays a hand-issued artifact created under the temporary org-policy lift
# recorded in section 2 of that same file. Adding it would also make every
# `terraform plan` diff carry key material.
#
# WHY THE IMPORT BLOCKS MATTER MORE THAN THE RESOURCES. Declaring these without
# importing them makes the next apply CREATE a second Android app with a new app id.
#
# STATED AT THE STRENGTH IT IS ACTUALLY KNOWN, because the first version of this
# comment overstated it and the overstatement was relayed to the owner. The FCM
# SENDER ID is the project NUMBER (687844045024), not the app id, and the project
# number does not change when an app record is recreated. What IS known: the
# google-services.json compiled into every installed APK carries the app id
# (mobilesdk_app_id) as well as the project number, and an installed app cannot be
# handed a new one without a new build. Whether pushes then stop is NOT proven and
# is not claimed here.
#
# What would settle it, in order and cheaply: read the fields in the config the
# release build actually embeds, then send a controlled push to an install carrying
# the old app id after the record has been recreated. Until somebody does that,
# preserving the app id is prudence rather than a measured requirement - which is
# reason enough to import rather than recreate, and not reason enough to tell the
# owner push would break.

variable "firebase_push_identity_project" {
  type        = string
  default     = "veyviz-staging"
  description = <<-EOT
    The project that owns the Firebase app and the FCM sender identity. These
    resources are switched on only when this root is targeting that project, so
    the other profiles rendered from envs/prod (veyviz-product, vevyiz-tenants,
    veyviz-qa) are untouched by this file. Set to null to opt a profile out.
  EOT
}

variable "firebase_android_app_id" {
  type        = string
  default     = "1:687844045024:android:7c30198664f74b496ba085"
  description = <<-EOT
    The LIVE Firebase Android app id, used as the import id. It is not a name we
    choose: it is issued by Firebase, and the config an installed phone carries
    embeds it. Read it back rather than editing it here from memory - GET
    firebase.googleapis.com/v1beta1/projects/veyviz-staging/androidApps, with a
    bearer token from `gcloud auth print-access-token`.

    No bracket placeholder in this heredoc, deliberately: the placeholder gate
    scans heredoc bodies now, and a documentation heredoc is not exempt from it.
  EOT
}

variable "firebase_android_package_name" {
  type        = string
  default     = "ai.veyviz.mobile.v1"
  description = "Android package of the app the sender pushes to. Matches apps/mobile app.json."
}

locals {
  # A set with either one element or none. `count` cannot be used, because an
  # import block can only be made conditional through for_each (Terraform >= 1.7),
  # and an import block naming a resource instance that does not exist is a hard
  # plan failure for every phase of the deploy - not a skipped step.
  firebase_push = (
    var.firebase_push_identity_project != null && var.gcp_project_id == var.firebase_push_identity_project
    ? toset([var.gcp_project_id])
    : toset([])
  )

  eas_fcm_push_account_id = "eas-fcm-push"
  eas_fcm_push_role       = "roles/firebasecloudmessaging.admin"
  eas_fcm_push_emails = {
    for project in local.firebase_push :
    project => "${local.eas_fcm_push_account_id}@${project}.iam.gserviceaccount.com"
  }
}

import {
  for_each = local.firebase_push
  to       = google_firebase_project.this[each.key]
  id       = "projects/${each.key}"
}

resource "google_firebase_project" "this" {
  for_each = local.firebase_push
  provider = google-beta

  project = each.key
}

import {
  for_each = local.firebase_push
  to       = google_firebase_android_app.mobile[each.key]
  id       = "projects/${each.key}/androidApps/${var.firebase_android_app_id}"
}

resource "google_firebase_android_app" "mobile" {
  for_each = local.firebase_push
  provider = google-beta

  project      = each.key
  display_name = "Veyviz Mobile (staging)"
  package_name = var.firebase_android_package_name

  # ABANDON, not the provider default DELETE. The owner has standing authority to
  # tear veyviz-staging down and rebuild it, and that must not take the app id with
  # it - installed APKs embed it and cannot be handed a new one without a new build.
  # See the header for what is proven about that and what is not. On destroy this
  # leaves the app alive and only drops it from state; the next apply re-adopts it
  # through the import block above.
  deletion_policy = "ABANDON"

  depends_on = [google_firebase_project.this]
}

import {
  for_each = local.firebase_push
  to       = google_service_account.eas_fcm_push[each.key]
  id       = "projects/${each.key}/serviceAccounts/${local.eas_fcm_push_emails[each.key]}"
}

resource "google_service_account" "eas_fcm_push" {
  for_each = local.firebase_push

  project      = each.key
  account_id   = local.eas_fcm_push_account_id
  display_name = "EAS FCM push sender"
  # Verbatim from the live account. Omitting it made the first import plan
  # "description -> null", i.e. the adoption would have quietly erased the one
  # sentence saying what the account is for. Read it, do not invent it.
  description = "Expo push service calls FCM V1 as this identity"

  # Known ceiling, stated rather than left to be re-derived: a destroy DOES delete
  # this account, and deleting it invalidates the key already shipped to the push
  # provider. Recovering means lifting the org policy again, issuing a new key and
  # rebuilding the mobile app. prevent_destroy is deliberately NOT set, because it
  # would block the teardown-and-rebuild the owner is standing-authorised to run.
}

# _member, never _binding. google_project_iam_binding is authoritative for the
# whole role and would strip every other principal that holds it.
import {
  for_each = local.firebase_push
  to       = google_project_iam_member.eas_fcm_push[each.key]
  id       = "${each.key} ${local.eas_fcm_push_role} serviceAccount:${local.eas_fcm_push_emails[each.key]}"
}

resource "google_project_iam_member" "eas_fcm_push" {
  for_each = local.firebase_push

  project = each.key
  role    = local.eas_fcm_push_role
  member  = "serviceAccount:${google_service_account.eas_fcm_push[each.key].email}"
}
