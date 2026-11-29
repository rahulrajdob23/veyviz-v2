{{- define "veyviz-hub.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "veyviz-hub.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name (include "veyviz-hub.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.labels" -}}
app.kubernetes.io/name: {{ include "veyviz-hub.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: veyviz-hub
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version | replace "+" "_" }}
veyviz.io/tenant: {{ .Values.tenant.id | quote }}
veyviz.io/isolation-tier: {{ .Values.tenant.isolationTier | quote }}
{{- end -}}

{{- define "veyviz-hub.commonLabels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: veyviz-hub
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version | replace "+" "_" }}
veyviz.io/tenant: {{ .Values.tenant.id | quote }}
veyviz.io/isolation-tier: {{ .Values.tenant.isolationTier | quote }}
{{- end -}}
{{- define "veyviz-hub.image" -}}
{{- $root := .root -}}
{{- $name := .name -}}
{{- $default := .default -}}
{{- $entry := index $root.Values.images $name | default dict -}}
{{- $registry := trimSuffix "/" ($root.Values.global.imageRegistry | default "") -}}
{{- $repository := $entry.repository | default (printf "%s/%s" $registry $name) -}}
{{- if $entry.digest -}}
{{- printf "%s@%s" $repository $entry.digest -}}
{{- else if $entry.tag -}}
{{- printf "%s:%s" $repository $entry.tag -}}
{{- else -}}
{{- $default -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.runtimeFeatureEnabled" -}}
{{- $name := .name -}}
{{- $allowed := list "dashboardStatsStream" "topologyAlerts" "deviceForensicsValidation" "forensicsAiInbox" "facadeIam" "tenancyNativeCredential" -}}
{{- if not (has $name $allowed) -}}{{ fail "Unknown runtime compatibility feature" }}{{- end -}}
{{- $features := .root.Values.runtimeFeatures | default dict -}}
{{- if not (kindIs "map" $features) -}}{{ fail "runtimeFeatures must be a map" }}{{- end -}}
{{- range $key, $value := $features -}}
{{- if or (not (has $key $allowed)) (not (kindIs "bool" $value)) -}}{{ fail "runtimeFeatures accepts only the six named boolean feature bindings" }}{{- end -}}
{{- end -}}
{{- if hasKey $features $name -}}{{ index $features $name }}{{- else -}}true{{- end -}}
{{- end -}}

{{- define "veyviz-hub.runtimeValue" -}}
{{- $root := .root -}}
{{- $name := .name -}}
{{- $values := $root.Values.runtimePlaceholders | default dict -}}
{{- $dashboard := $root.Values.dashboardRuntime | default dict -}}
{{- if and (hasKey $root.Values "dashboardRuntime") (not (kindIs "map" $root.Values.dashboardRuntime)) -}}{{ fail "dashboardRuntime must be a map" }}{{- end -}}
{{- $dashboardKeys := dict "dashboard-stats-stream-enabled" "streamEnabled" "dashboard-stats-trial-scope" "trialScope" "analytics-exact-crossing-enabled" "exactCrossingEnabled" -}}
{{- range $key, $value := $dashboard -}}
{{- if or (not (has $key (list "streamEnabled" "trialScope" "exactCrossingEnabled"))) (not (kindIs "string" $value)) -}}{{ fail "dashboardRuntime accepts only streamEnabled, trialScope and exactCrossingEnabled strings" }}{{- end -}}
{{- if and (eq $key "streamEnabled") (not (has $value (list "0" "1"))) -}}{{ fail "dashboardRuntime.streamEnabled must be 0 or 1" }}{{- end -}}
{{- if and (eq $key "exactCrossingEnabled") (not (has $value (list "false" "true"))) -}}{{ fail "dashboardRuntime.exactCrossingEnabled must be false or true" }}{{- end -}}
{{- if and (eq $key "trialScope") (ne $value "") (not (regexMatch "^[a-z0-9][a-z0-9-]{0,179}:[A-Za-z0-9][A-Za-z0-9-]{0,127}$" $value)) -}}{{ fail "dashboardRuntime.trialScope must be empty or canonical tenant:site" }}{{- end -}}
{{- end -}}
{{- if and (hasKey $dashboardKeys $name) (hasKey $dashboard (index $dashboardKeys $name)) -}}
{{- index $dashboard (index $dashboardKeys $name) -}}
{{- else if hasKey $values $name -}}
{{- index $values $name -}}
{{- else if eq $name "secret-prefix" -}}
{{- printf "veyviz-%s-%s" (include "veyviz-hub.runtimeValue" (dict "root" $root "name" "env")) (include "veyviz-hub.runtimeValue" (dict "root" $root "name" "cell-or-tier")) -}}
{{- else -}}
{{- printf "<%s>" $name -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.dashboardRuntimeChecksum" -}}
{{- $stream := include "veyviz-hub.runtimeValue" (dict "root" .root "name" "dashboard-stats-stream-enabled") -}}
{{- if eq .owner "analytics-service" -}}
{{- toJson (dict "streamEnabled" $stream "exactCrossingEnabled" (include "veyviz-hub.runtimeValue" (dict "root" .root "name" "analytics-exact-crossing-enabled")) "exactCrossingConfig" .root.Values.analyticsExactCrossing.config) | sha256sum -}}
{{- else -}}
{{- toJson (dict "streamEnabled" $stream "trialScope" (include "veyviz-hub.runtimeValue" (dict "root" .root "name" "dashboard-stats-trial-scope"))) | sha256sum -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.forensicsOwnerTransportChecksum" -}}
{{- $watchlist := include "veyviz-hub.runtimeValue" (dict "root" . "name" "watchlist-service-tls-enabled") -}}
{{- $recordings := include "veyviz-hub.runtimeValue" (dict "root" . "name" "recordings-service-tls-enabled") -}}
{{- printf "WATCHLIST_SERVICE_TLS_ENABLED=%s\nRECORDINGS_SERVICE_TLS_ENABLED=%s\n" $watchlist $recordings | sha256sum -}}
{{- end -}}

{{- define "veyviz-hub.aiServiceDeploymentMode" -}}
{{- $aiService := .Values.aiService -}}
{{- if and (not (empty $aiService)) (not (kindIs "map" $aiService)) -}}{{ fail "aiService must be a map" }}{{- end -}}
{{- $aiService = $aiService | default dict -}}
{{- $mode := "on_premise" -}}
{{- if hasKey $aiService "deploymentMode" -}}
{{- $configured := index $aiService "deploymentMode" -}}
{{- if not (kindIs "string" $configured) -}}{{ fail "aiService.deploymentMode must be on_premise or cloud" }}{{- end -}}
{{- $configured = trim $configured -}}
{{- if ne $configured "" -}}{{- $mode = $configured -}}{{- end -}}
{{- end -}}
{{- if not (has $mode (list "on_premise" "cloud")) -}}
{{- fail "aiService.deploymentMode must be on_premise or cloud" -}}
{{- end -}}
{{- $mode -}}
{{- end -}}

{{- define "veyviz-hub.keycloakAdminUrl" -}}
{{- $keycloak := .Values.keycloak | default dict -}}
{{- $privateAdmin := .Values.keycloakAdminPrivateAccess | default dict -}}
{{- $machineIngress := .Values.machineIngress | default dict -}}
{{- $tailscale := $machineIngress.tailscale | default dict -}}
{{- if $keycloak.adminUrl -}}
{{- $keycloak.adminUrl -}}
{{- else if $keycloak.adminHostname -}}
{{- trimAll "/" $keycloak.adminHostname -}}
{{- else if and $privateAdmin.enabled $privateAdmin.hostname -}}
{{- $tailnetDomain := default ($tailscale.tailnetDomain | default "") ($privateAdmin.tailnetDomain | default "") -}}
{{- if $tailnetDomain -}}
{{- printf "%s.%s" $privateAdmin.hostname (trimAll "." $tailnetDomain) -}}
{{- else -}}
{{- $privateAdmin.hostname -}}
{{- end -}}
{{- else -}}
{{- "" -}}
{{- end -}}
{{- end -}}
{{- define "veyviz-hub.keycloakAdminFrontendUrl" -}}
{{- $adminHost := include "veyviz-hub.keycloakAdminUrl" . -}}
{{- $privateAdmin := .Values.keycloakAdminPrivateAccess | default dict -}}
{{- $scheme := default "https" $privateAdmin.scheme -}}
{{- if $adminHost -}}
{{- if or (hasPrefix "http://" $adminHost) (hasPrefix "https://" $adminHost) -}}
{{- printf "%s/keycloak" (trimSuffix "/keycloak" (trimAll "/" $adminHost)) -}}
{{- else -}}
{{- printf "%s://%s/keycloak" $scheme (trimAll "/" $adminHost) -}}
{{- end -}}
{{- else -}}
{{- "" -}}
{{- end -}}
{{- end -}}
{{- define "veyviz-hub.machineIngressRtspPublicBase" -}}
{{- $machineIngress := .Values.machineIngress | default dict -}}
{{- $tailscale := $machineIngress.tailscale | default dict -}}
{{- $runtimeBase := include "veyviz-hub.runtimeValue" (dict "root" . "name" "rtsp-publish-public-base") -}}
{{- if and $tailscale.enabled $tailscale.rtspPublicBase -}}
{{- $tailscale.rtspPublicBase -}}
{{- else if and $tailscale.enabled $tailscale.hostname $tailscale.tailnetDomain -}}
{{- printf "rtsp://%s.%s:8554" $tailscale.hostname (trimAll "." $tailscale.tailnetDomain) -}}
{{- else if and $tailscale.enabled $tailscale.hostname -}}
{{- printf "rtsp://%s:8554" $tailscale.hostname -}}
{{- else -}}
{{- $runtimeBase -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.machineIngressMqttPublicUrl" -}}
{{- $machineIngress := .Values.machineIngress | default dict -}}
{{- $tailscale := $machineIngress.tailscale | default dict -}}
{{- if and $tailscale.enabled $tailscale.mqttPublicUrl -}}
{{- $tailscale.mqttPublicUrl -}}
{{- else if and $tailscale.enabled $tailscale.hostname $tailscale.tailnetDomain -}}
{{- printf "mqtts://%s.%s:8883" $tailscale.hostname (trimAll "." $tailscale.tailnetDomain) -}}
{{- else if and $tailscale.enabled $tailscale.hostname -}}
{{- printf "mqtts://%s:8883" $tailscale.hostname -}}
{{- else -}}
{{- "" -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.aiClientMqttEnabled" -}}
{{- $config := .Values.aiClientMqtt | default dict -}}
{{- if not (kindIs "map" $config) -}}{{ fail "aiClientMqtt must be a map" }}{{- end -}}
{{- if and (hasKey $config "enabled") (not (kindIs "bool" $config.enabled)) -}}{{ fail "aiClientMqtt.enabled must be a boolean" }}{{- end -}}
{{- if $config.enabled -}}
{{- $ingress := .Values.machineIngress | default dict -}}
{{- $tailscale := $ingress.tailscale | default dict -}}
{{- $rtsps := $ingress.rtsps | default dict -}}
{{- if or (ne .Release.Namespace "veyviz-staging") (not .Values.runtimeBundle.enabled) (ne .Values.runtimeBundle.profile "cost-cell") (ne $ingress.mode "public-lb") (not $tailscale.enabled) (not $rtsps.enabled) -}}
{{- fail "AI MQTT requires the staging cost-cell public machine ingress with RTSPS enabled" -}}
{{- end -}}
{{- if ne (include "veyviz-hub.machineIngressMqttPublicUrl" .) "mqtts://mqtt-ingest-staging.veyviz.com:8883" -}}
{{- fail "AI MQTT must use the existing staging MQTT hostname" -}}
{{- end -}}
{{- range $pack := list "live-video" "platform-core" -}}
{{- if ne (include "veyviz-hub.servicePackEnabled" (dict "root" $ "servicePack" $pack)) "true" -}}{{ fail (printf "AI MQTT requires the %s service pack" $pack) }}{{- end -}}
{{- end -}}
{{- if or (not (regexMatch "^[1-9][0-9]{2,3}$" (toString $config.recheckMs))) (gt (int $config.recheckMs) 5000) -}}{{ fail "aiClientMqtt.recheckMs must be between 100 and 5000" }}{{- end -}}
{{- $image := index .Values.images "mqtt-bridge" | default dict -}}
{{- if not (regexMatch "^sha256:[0-9a-f]{64}$" ($image.digest | default "")) -}}{{ fail "AI MQTT requires a digest-pinned mqtt-bridge image" }}{{- end -}}
{{- "true" -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.aiClientMqttPublicUrl" -}}
{{- if include "veyviz-hub.aiClientMqttEnabled" . -}}
{{- replace ":8883" ":8885" (include "veyviz-hub.machineIngressMqttPublicUrl" .) -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.defaultTenantRealm" -}}
{{- include "veyviz-hub.runtimeValue" (dict "root" . "name" "tenant-realm-overlay") -}}
{{- end -}}

{{- define "veyviz-hub.allowedTenants" -}}
{{- $tenants := list -}}
{{- range (.Values.tenantCatalog.tenants | default list) -}}
{{- $realm := default .id .realm -}}
{{- if $realm -}}
{{- $tenants = append $tenants $realm -}}
{{- end -}}
{{- end -}}
{{- if gt (len $tenants) 0 -}}
{{- join "," $tenants -}}
{{- else -}}
{{- include "veyviz-hub.runtimeValue" (dict "root" . "name" "keycloak-allowed-tenants-overlay") -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.realmDisplayName" -}}
{{- $root := .root -}}
{{- $realm := .realm -}}
{{- $displayName := default $root.Values.tenant.displayName "" -}}
{{- range ($root.Values.tenantCatalog.tenants | default list) -}}
{{- $tenantRealm := default .id .realm -}}
{{- if and $tenantRealm (eq $tenantRealm $realm) -}}
{{- $displayName = default $displayName .displayName -}}
{{- end -}}
{{- end -}}
{{- default $realm $displayName -}}
{{- end -}}

{{- define "veyviz-hub.tenantMenuConfigJson" -}}
{{- $menu := dict -}}
{{- $defaultMenu := .Values.tenantCatalog.defaultMenuConfig | default dict -}}
{{- if $defaultMenu -}}
{{- $_ := set $menu "default" $defaultMenu -}}
{{- end -}}
{{- $topLevelIds := list "dashboard" "alerts" "watchlist" "analytics" "live" "lnpr" "recordings" "operationsLedger" "forensics" "siteTopology" "iam" "settings" -}}
{{- range (.Values.tenantCatalog.tenants | default list) -}}
{{- $realm := default .id .realm -}}
{{- if $realm -}}
{{- $entry := deepCopy (.menuConfig | default dict) -}}
{{- $topLevel := deepCopy (get $entry "topLevel" | default dict) -}}
{{- range $module, $enabled := (.modules | default dict) -}}
{{- if has $module $topLevelIds -}}
{{- $_ := set $topLevel $module $enabled -}}
{{- end -}}
{{- end -}}
{{- if $topLevel -}}
{{- $_ := set $entry "topLevel" $topLevel -}}
{{- end -}}
{{- $_ := set $menu $realm $entry -}}
{{- end -}}
{{- end -}}
{{- range $realm, $entry := (.Values.tenantCatalog.additionalMenuConfigs | default dict) -}}
{{- if or (eq $realm "default") (hasKey $menu $realm) -}}
{{- fail (printf "tenantCatalog.additionalMenuConfigs must not replace default or catalog tenant %s" $realm) -}}
{{- end -}}
{{- $_ := set $menu $realm $entry -}}
{{- end -}}
{{- toJson $menu -}}
{{- end -}}

{{- define "veyviz-hub.tenantDiscoveryConfigJson" -}}
{{- $tenants := list -}}
{{- range (.Values.tenantCatalog.tenants | default list) -}}
{{- $realm := default .id .realm -}}
{{- if $realm -}}
{{- $discovery := .discovery | default dict -}}
{{- $emails := get $discovery "emails" | default list -}}
{{- $emailDomains := get $discovery "emailDomains" | default list -}}
{{- $entry := dict "realm" $realm "displayName" (default $realm .displayName) "emails" $emails "emailDomains" $emailDomains -}}
{{- $tenants = append $tenants $entry -}}
{{- end -}}
{{- end -}}
{{- toJson (dict "tenants" $tenants) -}}
{{- end -}}

{{- define "veyviz-hub.tenantWorkspaceCatalogJson" -}}
{{- $catalog := dict -}}
{{- range (.Values.tenantCatalog.tenants | default list) -}}
{{- $realm := default .id .realm -}}
{{- if $realm -}}
{{- $displayName := default $realm .displayName -}}
{{- $report := .report | default dict -}}
{{- $siteName := default $displayName (get $report "siteName") -}}
{{- $_ := set $catalog $realm (dict "displayName" $displayName "siteName" $siteName) -}}
{{- end -}}
{{- end -}}
{{- if and (eq (len $catalog) 0) .Values.tenant.id -}}
{{- $fallbackDisplayName := default .Values.tenant.id .Values.tenant.displayName -}}
{{- $_ := set $catalog .Values.tenant.id (dict "displayName" $fallbackDisplayName "siteName" $fallbackDisplayName) -}}
{{- end -}}
{{- toJson $catalog -}}
{{- end -}}

{{- define "veyviz-hub.reportTenantCatalogJson" -}}
{{- $reports := dict -}}
{{- range (.Values.tenantCatalog.tenants | default list) -}}
{{- $realm := default .id .realm -}}
{{- $report := .report | default dict -}}
{{- if and $realm $report -}}
{{- $entry := dict -}}
{{- range $key, $value := $report -}}
{{- if kindIs "string" $value -}}
{{- $_ := set $entry $key $value -}}
{{- end -}}
{{- end -}}
{{- $_ := set $reports $realm $entry -}}
{{- end -}}
{{- end -}}
{{- toJson $reports -}}
{{- end -}}

{{- define "veyviz-hub.operationsLedgerTenantConfigJson" -}}
{{- $config := dict -}}
{{- range (.Values.tenantCatalog.tenants | default list) -}}
{{- $realm := default .id .realm -}}
{{- if $realm -}}
{{- $modules := .modules | default dict -}}
{{- $services := .services | default dict -}}
{{- $ops := get $services "operationsLedger" | default dict -}}
{{- $enabled := true -}}
{{- if hasKey $modules "operationsLedger" -}}
{{- $enabled = get $modules "operationsLedger" -}}
{{- end -}}
{{- if hasKey $ops "enabled" -}}
{{- $enabled = get $ops "enabled" -}}
{{- end -}}
{{- $entry := dict "enabled" $enabled -}}
{{- if hasKey $ops "enabledSiteIds" -}}
{{- $_ := set $entry "enabledSiteIds" (get $ops "enabledSiteIds") -}}
{{- end -}}
{{- if hasKey $ops "rulePacks" -}}
{{- $_ := set $entry "rulePacks" (get $ops "rulePacks") -}}
{{- end -}}
{{- if hasKey $ops "identityEnabled" -}}
{{- $_ := set $entry "identityEnabled" (get $ops "identityEnabled") -}}
{{- end -}}
{{- if hasKey $ops "reportsEnabled" -}}
{{- $_ := set $entry "reportsEnabled" (get $ops "reportsEnabled") -}}
{{- end -}}
{{- $_ := set $config $realm $entry -}}
{{- end -}}
{{- end -}}
{{- range $realm, $entry := (.Values.operationsLedger.tenantConfigOverrides | default dict) -}}
{{- $_ := set $config $realm (deepCopy $entry) -}}
{{- end -}}
{{- toJson $config -}}
{{- end -}}

{{- define "veyviz-hub.effectiveTenantCapabilities" -}}
{{- $capabilities := deepCopy (.Values.tenant.capabilities | default dict) -}}
{{- $tenants := .Values.tenantCatalog.tenants | default list -}}
{{- if gt (len $tenants) 0 -}}
{{- range $name, $defaultEnabled := $capabilities -}}
{{- $enabled := false -}}
{{- range $tenants -}}
{{- $modules := .modules | default dict -}}
{{- $tenantEnabled := $defaultEnabled -}}
{{- if hasKey $modules $name -}}
{{- $tenantEnabled = get $modules $name -}}
{{- end -}}
{{- if $tenantEnabled -}}
{{- $enabled = true -}}
{{- end -}}
{{- end -}}
{{- $_ := set $capabilities $name $enabled -}}
{{- end -}}
{{- end -}}
{{- /*
Operator opt-out. A deployment that does not need a service should not run it,
even if some tenant still lists the module. `false` therefore wins over the
tenant union above; the key is absent by default, which leaves it enabled.
*/ -}}
{{- if eq (toString (.Values.forensics | default dict).enabled) "false" -}}
{{- $_ := set $capabilities "forensics" false -}}
{{- end -}}
{{- if eq (toString (.Values.operationsLedger | default dict).enabled) "false" -}}
{{- $_ := set $capabilities "operationsLedger" false -}}
{{- end -}}
{{- toYaml $capabilities -}}
{{- end -}}

{{- define "veyviz-hub.capabilityEnabled" -}}
{{- $root := .root -}}
{{- $capability := .capability -}}
{{- $capabilities := include "veyviz-hub.effectiveTenantCapabilities" $root | fromYaml -}}
{{- if hasKey $capabilities $capability -}}
{{- if get $capabilities $capability -}}true{{- else -}}false{{- end -}}
{{- else -}}
true
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.servicePackEnabled" -}}
{{- $root := .root -}}
{{- $servicePack := .servicePack -}}
{{- if or (eq $servicePack "platform-core") (eq $servicePack "external-ingest") -}}
true
{{- else if eq $servicePack "analytics" -}}
{{- $analytics := eq (include "veyviz-hub.capabilityEnabled" (dict "root" $root "capability" "analytics")) "true" -}}
{{- $lnpr := eq (include "veyviz-hub.capabilityEnabled" (dict "root" $root "capability" "lnpr")) "true" -}}
{{- $operationsLedger := eq (include "veyviz-hub.capabilityEnabled" (dict "root" $root "capability" "operationsLedger")) "true" -}}
{{- if or $analytics $lnpr $operationsLedger -}}true{{- else -}}false{{- end -}}
{{- else -}}
{{- $servicePackCapabilityMap := dict "alerts" "alerts" "forensics" "forensics" "forensics-migrate" "forensics" "integrations" "integrations" "live-video" "live" "recordings" "recordings" "reports" "reports" "watchlist" "watchlist" -}}
{{- $capability := get $servicePackCapabilityMap $servicePack -}}
{{- if $capability -}}
{{ include "veyviz-hub.capabilityEnabled" (dict "root" $root "capability" $capability) }}
{{- else -}}
true
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.apiGatewayCoreRouteGroups" -}}
{{- $groups := list "core" -}}
{{- if eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "recordings")) "true" -}}{{- $groups = append $groups "recordings" -}}{{- end -}}
{{- if eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "watchlist")) "true" -}}{{- $groups = append $groups "watchlist" -}}{{- end -}}
{{- if eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "forensics")) "true" -}}{{- $groups = append $groups "forensics" -}}{{- end -}}
{{- if eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "reports")) "true" -}}{{- $groups = append $groups "reports" -}}{{- end -}}
{{- if eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "siteTopology")) "true" -}}{{- $groups = append $groups "topology" -}}{{- end -}}
{{- $analytics := eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "analytics")) "true" -}}
{{- $lnpr := eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "lnpr")) "true" -}}
{{- $operationsLedger := eq (include "veyviz-hub.capabilityEnabled" (dict "root" . "capability" "operationsLedger")) "true" -}}
{{- if or $analytics $lnpr $operationsLedger -}}{{- $groups = append $groups "analytics" -}}{{- end -}}
{{- join "," $groups -}}
{{- end -}}

{{- define "veyviz-hub.vernemqExtraClientCaCertificatesJson" -}}
{{- $liveVideo := index .Values "liveVideo" | default dict -}}
{{- $mqtt := index $liveVideo "mqtt" | default dict -}}
{{- $clientCaBundle := index $mqtt "clientCaBundle" | default dict -}}
{{- $certs := index $clientCaBundle "extraCertificates" | default list -}}
{{- toJson $certs -}}
{{- end -}}

{{- define "veyviz-hub.gsaEmail" -}}
{{- $root := .root -}}
{{- $name := .name -}}
{{- $workloadIdentity := index $root.Values "workloadIdentity" | default dict -}}
{{- $accounts := index $workloadIdentity "googleServiceAccounts" | default dict -}}
{{- $deriveAccounts := index $workloadIdentity "deriveGoogleServiceAccounts" | default list -}}
{{- $explicit := index $accounts $name -}}
{{- if and $explicit (ne (toString $explicit) "") -}}
{{- $explicit -}}
{{- else if not (has $name $deriveAccounts) -}}
{{- "" -}}
{{- else -}}
{{- $project := include "veyviz-hub.runtimeValue" (dict "root" $root "name" "project-id") -}}
{{- if hasPrefix "<" $project -}}
{{- printf "<gsa.%s>" $name -}}
{{- else -}}
{{- $terraform := index $root.Values "terraform" | default dict -}}
{{- $prefix := index $terraform "namePrefix" | default "veyviz" -}}
{{- $base := printf "%s-%s" $prefix $name | replace "_" "-" | trunc 23 | trimSuffix "-" -}}
{{- $hash := sha1sum $name | trunc 6 -}}
{{- printf "%s-%s@%s.iam.gserviceaccount.com" $base $hash $project -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.hpaManagesReplicas" -}}
{{- $root := .root -}}
{{- $name := .name -}}
{{- $autoscaling := index $root.Values "autoscaling" | default dict -}}
{{- $hpa := index $autoscaling "hpa" | default dict -}}
{{- $workloads := index $hpa "workloads" | default dict -}}
{{- $workload := index $workloads $name | default dict -}}
{{- if and (index $hpa "enabled") (hasKey $workloads $name) (ne (toString (index $workload "enabled")) "false") -}}
true
{{- else -}}
false
{{- end -}}
{{- end -}}

{{/* Forensics-only overrides do not change the shared runtime placeholder checksum. */}}
{{- define "veyviz-hub.forensicsIntegrationValue" -}}
{{- $overrides := default dict .root.Values.forensicsIntegration -}}
{{- if hasKey $overrides .key -}}
{{- $value := index $overrides .key -}}
{{- if or (kindIs "map" $value) (kindIs "slice" $value) -}}{{ toJson $value }}{{- else -}}{{ toString $value }}{{- end -}}
{{- else -}}
{{- include "veyviz-hub.runtimeValue" (dict "root" .root "name" .name) -}}
{{- end -}}
{{- end -}}
{{- define "veyviz-hub.i5Admission" -}}
{{- $fact := hasKey .Values "i5LedgerFactSecretVersion" -}}
{{- $reader := hasKey .Values "i5IamTaskRoleReaderSecretVersion" -}}
{{- if or $fact $reader -}}
  {{- if not (and $fact $reader) -}}{{ fail "I5 requires both immutable credential versions" }}{{- end -}}
  {{- $fv := toString (index .Values "i5LedgerFactSecretVersion") -}}
  {{- $rv := toString (index .Values "i5IamTaskRoleReaderSecretVersion") -}}
  {{- if or (not (regexMatch "^[1-9][0-9]*$" $fv)) (not (regexMatch "^[1-9][0-9]*$" $rv)) -}}{{ fail "I5 credential versions must be positive immutable integers" }}{{- end -}}
  {{- if or (not .Values.runtimeBundle.enabled) (not (has (.Values.runtimeBundle.profile | default "default") (list "default" "cost-cell"))) (not .Values.iamService.enabled) (not .Values.operationsLedger.enabled) (ne (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "alerts")) "true") (ne (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "platform-core")) "true") -}}{{ fail "I5 requires supported runtime, IAM, Alerts and Ledger packs" }}{{- end -}}
  {{- print "true" -}}
{{- end -}}
{{- end -}}

{{- define "veyviz-hub.i5EffectiveAlertsTls" -}}
{{- if include "veyviz-hub.i5Admission" . -}}true{{- else -}}{{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-service-tls-enabled") }}{{- end -}}
{{- end -}}

{{- define "veyviz-hub.staffGroupsTrialRealm" -}}
{{- if hasKey .Values "staffGroupsTrialRealm" -}}
  {{- $realm := .Values.staffGroupsTrialRealm -}}
  {{- if not (kindIs "string" $realm) -}}{{ fail "staffGroupsTrialRealm must be a string" }}{{- end -}}
  {{- if $realm -}}
    {{- if not (regexMatch "^[a-z0-9][a-z0-9-]{0,127}$" $realm) -}}{{ fail "staffGroupsTrialRealm must be one canonical realm" }}{{- end -}}
    {{- if or (ne .Release.Name "veyviz-staging") (ne .Release.Namespace "veyviz-staging") (not .Values.runtimeBundle.enabled) (ne .Values.runtimeBundle.profile "cost-cell") (not .Values.iamService.enabled) (ne (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "platform-core")) "true") -}}{{ fail "Staff Groups trial requires the staging cost cell, IAM and platform-core" }}{{- end -}}
    {{- $realm -}}
  {{- end -}}
{{- end -}}
{{- end -}}
