{{- define "brdysch.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "brdysch.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "brdysch.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "brdysch.labels" -}}
helm.sh/chart: {{ include "brdysch.chart" . }}
{{ include "brdysch.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "brdysch.selectorLabels" -}}
app.kubernetes.io/name: {{ include "brdysch.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "brdysch.serverName" -}}
{{- printf "%s-server" (include "brdysch.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "brdysch.clientName" -}}
{{- printf "%s-client" (include "brdysch.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "brdysch.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "brdysch.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/* Chart-managed password Secret is rendered only for the parts-based DATABASE_URL with an inline password. */}}
{{- define "brdysch.managedDbSecret" -}}
{{- if and (not .Values.database.url) (not .Values.database.existingSecret) (not .Values.database.passwordSecret) .Values.database.password }}true{{- end }}
{{- end }}

{{- define "brdysch.dbPasswordSecretName" -}}
{{- default (printf "%s-database" (include "brdysch.fullname" .)) .Values.database.passwordSecret }}
{{- end }}

{{/*
DATABASE_URL for the parts-based form. $(DATABASE_USER)/$(DATABASE_PASSWORD) are expanded by the kubelet
from earlier env entries, so the password never appears in the Pod spec.
*/}}
{{- define "brdysch.databaseUrl" -}}
{{- $auth := "$(DATABASE_USER)" -}}
{{- if or .Values.database.password .Values.database.passwordSecret -}}
{{- $auth = "$(DATABASE_USER):$(DATABASE_PASSWORD)" -}}
{{- end -}}
{{- $url := printf "postgres://%s@%s:%v/%s" $auth .Values.database.host .Values.database.port .Values.database.name -}}
{{- with .Values.database.sslMode -}}
{{- $url = printf "%s?sslmode=%s" $url . -}}
{{- end -}}
{{- $url -}}
{{- end }}

{{/* Redis is configured either via server.redis.url or through server.extraEnv (REDIS_URL). */}}
{{- define "brdysch.redisUrl" -}}
{{- if .Values.server.redis.url -}}
true
{{- else -}}
{{- range .Values.server.extraEnv -}}
{{- if eq .name "REDIS_URL" -}}
true
{{- end -}}
{{- end -}}
{{- end -}}
{{- end }}
