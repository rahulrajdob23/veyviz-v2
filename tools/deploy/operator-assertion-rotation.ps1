# Pure helpers for the operator-assertion rotation overrides.
#
# They live in their own file for one reason: the deploy orchestrator is a SCRIPT that runs
# on load, so nothing defined inside it can be called from a test, and its -DryRun path
# returns before the release lookup is reached. That made the sticky-kid selection look
# untestable when it was merely untested -- a function returning a constant wrong kid kept
# every gate green. Dot-sourced by `invoke-veyviz-product-greenfield-deploy.ps1` and by its
# node:test suite, which feeds these fake `helm history` / `helm get values` output.
#
# What a wrong answer costs: the retirement step publishes a Secret Manager version holding
# only the kid this function reports, so reporting a kid the running pods do not sign with
# retires the only key they DO sign with, and every operator approval fails closed.

# The value grammar for all three rotation overrides.
#
# Narrow on purpose, and NOT the same rule as tenancy's ring parser -- it is strictly
# tighter, so it can only refuse a value tenancy would have accepted, never admit one it
# would not. Two separate consumers force that:
#
#   - tenancy's `parseKeyRing` (services/tenancy/src/operator-assertion.ts) splits the ring
#     on `,` and each entry on its first `=`, so a kid containing either can never name an
#     entry whatever Secret Manager holds;
#   - `helm --set-string path=value` re-parses the value, and its metacharacters SILENTLY
#     REWRITE it: measured against a read-only render, `{a}` arrives as `[a]` and `a"b`
#     arrives as `ab`. Tenancy accepts `{a}` as a ring kid, so a rotation naming it would
#     deploy a green run whose gateway signs a kid nobody holds.
#
# Whitespace is refused too, INCLUDING a single trailing newline. Tenancy TRIMS kids, so a
# padded kid would in fact match there; this is the tighter side of the difference, taken
# because a value whose printed form in a plan differs from the value that matches is not
# worth carrying.
#
# The anchor is `\z`, not `$`, and that is not a style choice. PowerShell/.NET `$` matches
# BEFORE one final newline, so `^...+$` accepts "a`n" -- measured, not reasoned about. Every
# consumer trims, so that particular value could not have caused a wrong-kid outage, but it
# made the allowed-character and whitespace sentences above false, and a grammar whose stated
# rule and actual rule differ is one edit away from being wrong about something that matters.
# `\z` is end-of-string with no exception. Do not "simplify" it back to `$`.
#
# The one operator mistake this cannot see is a well-formed kid that is simply not in the
# ring; nothing runnable from this repository can read Secret Manager. `<newkid>` copied
# literally out of the runbook IS refused here, by the grammar, before any phase runs --
# earlier than the chart validator's --reject-placeholders rule, which only fires after the
# Tailscale operator upgrade has already mutated the cluster.
$RotationOverrideValuePattern = '^[A-Za-z0-9._-]+\z'

function Test-RotationOverrideValue {
  param([Parameter(Mandatory)][AllowEmptyString()][string]$Value)
  return [bool]($Value -match $RotationOverrideValuePattern)
}

function Select-LastDeployedRevision {
  # `helm get values` with no --revision returns Helm's LAST revision, not the last one
  # that reached the cluster: Helm records a failed upgrade as a revision before it
  # attempts any rollback, and `Releases.Last` is highest-numbered, not last-proven.
  #
  # So a step 3 that fails after its revision is written leaves the new kid on the newest
  # revision while the pods still sign the old one. Reading that back would carry the new
  # kid forward and let step 4 retire the key the pods actually use. Selecting the last
  # revision whose status is `deployed` is what makes the read agree with the pods: a
  # failed revision is skipped, and a successful --atomic rollback writes a NEW revision
  # in status `deployed` carrying the rolled-back values, which is exactly what is running.
  #
  # Skipping a newer revision is only safe when the newer revision is BEHIND the chosen one.
  # If any revision numbered ABOVE the last deployed one exists, the release is mid-failure or
  # mid-convergence: helm never left it deployed, so nothing here knows whether those pods
  # took the old kid, the new one, or a mixture. Reading the older revision's kid and carrying
  # it forward would be a guess presented as a fact, and step 4 retires a key on the strength
  # of it. This REFUSES instead. That costs an operator one explicit
  # -OperatorAssertionActiveKid on a broken release, which is the cheaper failure.
  #
  # The rule is "any revision above the chosen one", not a status allowlist, because the
  # chosen revision is the MAXIMUM deployed one -- so anything above it is by construction not
  # deployed, whatever helm calls it (failed, pending-upgrade, pending-rollback, uninstalling,
  # unknown). A successful --atomic rollback is unaffected: it writes a new revision in status
  # `deployed`, which becomes the chosen one and has nothing above it.
  #
  # A history with NO deployed revision at all is TWO different releases, and only one of
  # them is safe to answer 0 for. See the discriminator below.
  param([Parameter(Mandatory)][AllowEmptyString()][string]$HistoryJson)
  if (-not $HistoryJson.Trim()) { return 0 }
  # Parsed into a variable FIRST, then wrapped. Windows PowerShell 5.1's ConvertFrom-Json
  # writes a JSON array as ONE pipeline object instead of enumerating it, so both
  # `@($json | ConvertFrom-Json)` and `@(ConvertFrom-Json -InputObject $json)` yield a
  # one-element array holding the array, and every downstream filter matches nothing.
  # Measured, not assumed: each of those returned 0 for a history whose second revision was
  # deployed -- the exact silent-zero this function exists to avoid. `@($variable)` unrolls.
  $parsed = ConvertFrom-Json -InputObject $HistoryJson
  $entries = @($parsed)
  $revisions = @(
    $entries |
      Where-Object { $_ -and ([string]$_.status) -eq 'deployed' } |
      ForEach-Object { [int]$_.revision }
  )
  if ($revisions.Count -eq 0) {
    # THE DISCRIMINATOR IS "has this release ever been deployed", NOT "is there a deployed
    # revision now". The previous round conflated the two and returned 0 for both, which is
    # right for one release and an outage for the other.
    #
    # Safe: a first install that never came up. Helm can only have written `pending-install`,
    # `pending-upgrade`, `pending-rollback` or `failed`, no pod ever took a kid, so there is
    # no stale kid to guess at and 0 is the truth. Refusing here would block the re-run that
    # fixes it.
    #
    # The outage: a cell that HAS rotated, whose manual rollback then failed. `helm rollback`
    # marks the deployed revision `superseded` BEFORE it attempts the rollback, so a rollback
    # that fails leaves `superseded, superseded, failed` -- pods still signing some kid, and
    # nothing here able to say which. Answering 0 there DROPS the sticky kid, the next
    # upgrade renders the values-file default, and the rotation is reverted by a run that
    # reports success. That is the same shape as the retirement step this lane already fixed
    # once: the operation looks like it succeeded and does the opposite.
    #
    # So any status Helm only reaches by moving a revision OUT of `deployed` -- `superseded`,
    # `uninstalled`, `uninstalling` -- is evidence the release reached the cluster, and so is
    # any status not on the never-live list at all, which is what makes a Helm that grows a
    # new status fail closed rather than silently rejoin the 0 path.
    $neverLiveStatuses = @('pending-install', 'pending-upgrade', 'pending-rollback', 'failed')
    $everLive = @(
      $entries |
        Where-Object { $_ -and ([string]$_.status) -notin $neverLiveStatuses } |
        ForEach-Object { "$([int]$_.revision) ($([string]$_.status))" }
    )
    if ($everLive.Count -gt 0) {
      throw ('Helm history for this release is not settled: no revision is in status ' +
        'deployed, but this release has reached the cluster before -- ' +
        ($everLive -join ', ') + '. The pods may still be signing a kid this history cannot ' +
        'name, so carrying nothing forward would render the values-file default and revert ' +
        'the rotation on a run that reports success. Converge or roll back the release, or ' +
        'name the kid explicitly with -OperatorAssertionActiveKid.')
    }
    return 0
  }
  $chosen = [int](($revisions | Measure-Object -Maximum).Maximum)
  $unsettled = @(
    $entries |
      Where-Object { $_ -and ([int]$_.revision) -gt $chosen } |
      ForEach-Object { "$([int]$_.revision) ($([string]$_.status))" }
  )
  if ($unsettled.Count -gt 0) {
    throw ("Helm history for this release is not settled: revision $chosen is the last one " +
      "that reached status deployed, but newer revisions exist that did not -- " +
      ($unsettled -join ', ') + '. The pods may be running either kid or a mixture, so ' +
      'carrying one forward from an older revision would be a guess. Converge or roll back ' +
      'the release, or name the kid explicitly with -OperatorAssertionActiveKid.')
  }
  return $chosen
}

function Get-OperatorAssertionActiveKidFromValues {
  # `helm get values --output json` prints the USER-SUPPLIED value stack. Absent keys are
  # absent rather than null, so every level is probed before it is read; a release that
  # never set one returns '' and the caller carries nothing forward.
  #
  # The value is returned EXACTLY as the release holds it. It used to be `.Trim()`ed, which
  # normalised the one value the grammar's `\z` anchor exists to catch: `"a`n"` became `"a"`
  # and passed. The grammar was then only ever exercised on values typed on the command line,
  # where it is checked before anything runs -- and bypassed on the one path where the value
  # comes from outside this repository. Validate what was received, not a cleaned-up copy.
  param([Parameter(Mandatory)][AllowEmptyString()][string]$ValuesJson)
  if (-not $ValuesJson.Trim()) { return '' }
  $values = ConvertFrom-Json -InputObject $ValuesJson
  if (-not $values) { return '' }
  if (-not $values.PSObject.Properties['tenancy']) { return '' }
  if (-not $values.tenancy -or -not $values.tenancy.PSObject.Properties['operatorAssertionActiveKid']) {
    return ''
  }
  return [string]$values.tenancy.operatorAssertionActiveKid
}

# What the rehearsal prints where the run puts a revision number. A -DryRun has no cluster to
# ask, so this is the one place the two argument vectors legitimately differ, and it is shared
# rather than typed twice so a test can substitute it and compare the rest for equality.
$DeployedKidRevisionPlaceholder = '<last-deployed>'

function Get-DeployedKidHelmCommandPlan {
  # ONE source for both helm reads, because the -DryRun rehearsal prints them and the
  # -Execute run issues them, and those two used to be independent literals in two places.
  # A rehearsal that prints a command the run does not issue -- or omits `--revision`, which
  # is the entire point of the last-deployed selection -- is a rehearsal of a different run.
  param(
    [Parameter(Mandatory)][string]$Release,
    [Parameter(Mandatory)][string]$Namespace,
    [Parameter(Mandatory)][AllowEmptyString()][string]$Revision
  )
  return [pscustomobject]@{
    History = @('history', $Release, '--namespace', $Namespace, '--output', 'json')
    Values = @(
      'get', 'values', $Release, '--namespace', $Namespace,
      '--revision', $Revision, '--output', 'json'
    )
  }
}

function Resolve-DeployedOperatorAssertionKid {
  # The composition of the two reads, kept here rather than in the orchestrator for the same
  # reason the helpers are: the orchestrator's script body runs on load and its -DryRun path
  # returns before this is reached, so nothing in it could be behaviour-tested. Reviewed
  # twice with the pieces covered and the composition not, which is a real hole: a wrapper
  # that dropped `--revision`, ignored the revision it selected, or returned a constant kid
  # kept every gate green while shipping the outage the pieces exist to prevent.
  #
  # $InvokeHelm is the only impure part. It takes one argument -- the helm argument vector --
  # and returns an object with .ExitCode and .Output (stdout joined into one string). The
  # orchestrator passes the real helm; the node suite passes a fake that records what it was
  # called with and hands back canned history and values.
  param(
    [Parameter(Mandatory)][string]$Release,
    [Parameter(Mandatory)][string]$Namespace,
    [Parameter(Mandatory)][scriptblock]$InvokeHelm
  )
  $planned = Get-DeployedKidHelmCommandPlan -Release $Release -Namespace $Namespace `
    -Revision $DeployedKidRevisionPlaceholder
  # No release, or helm cannot read its history: carry nothing forward and let the values
  # files decide, which is the correct answer for a first install.
  $history = & $InvokeHelm $planned.History
  if ([int]$history.ExitCode -ne 0) { return '' }
  $revision = Select-LastDeployedRevision -HistoryJson ([string]$history.Output)
  if ($revision -le 0) { return '' }

  $valuesArguments = (Get-DeployedKidHelmCommandPlan -Release $Release -Namespace $Namespace `
      -Revision "$revision").Values
  $values = & $InvokeHelm $valuesArguments
  if ([int]$values.ExitCode -ne 0) {
    throw 'Runtime could not read the deployed operator-assertion active kid.'
  }
  $deployedKid = Get-OperatorAssertionActiveKidFromValues -ValuesJson ([string]$values.Output)
  if ($deployedKid -and -not (Test-RotationOverrideValue $deployedKid)) {
    throw ("The kid deployed on revision $revision, '$deployedKid', cannot be carried " +
      'forward: it is outside the rotation override grammar, so re-asserting it through ' +
      '--set-string would not reproduce it. Pass -OperatorAssertionActiveKid explicitly.')
  }
  return $deployedKid
}

function Get-DeployedImageBaselineFromValues {
  # The digests the cell is running, with the commit each was built from.
  #
  # The image overlay is passed as `--values`, so `helm get values --output json` returns it.
  # `sourceRevision` and `originBuildId` are carried by generate-helm-image-values.mjs and
  # read by nothing in the chart; they exist so the deployed release can say WHICH COMMIT
  # produced each digest. Without that a reuse decision has nothing to diff against, and
  # diffing from the release-level commit would rule an image fresh that had itself been
  # carried forward from an older one.
  #
  # External mirror keys ride in the same map and are simply passed through; the build-set
  # tool iterates EXPECTED_IMAGES and never looks at them.
  param([Parameter(Mandatory)][AllowEmptyString()][string]$ValuesJson)
  if (-not $ValuesJson.Trim()) { return '{"images":{}}' }
  $values = ConvertFrom-Json -InputObject $ValuesJson
  if (-not $values -or -not $values.PSObject.Properties['images'] -or -not $values.images) {
    return '{"images":{}}'
  }
  return (ConvertTo-Json -InputObject ([pscustomobject]@{ images = $values.images }) -Depth 6 -Compress)
}

function Resolve-RecordSourceRevision {
  # WHICH COMMIT a signing record is attested against.
  #
  # `cloudbuild.sign-image.yaml` attests whatever `_SOURCE_REVISION` it is handed, so signing
  # a carried-forward digest under THIS run's commit produces a valid, verifiable attestation
  # naming source that image was never built from -- the one way an incremental build could
  # launder stale code past every downstream check. First-party records carry their own commit
  # from `imageOrigins`; mirrored support images have none and correctly fall back to the run's.
  #
  # It lives here, next to the baseline reader, so the choice can be EXECUTED by a test. As a
  # few lines inside the signing loop it could only be asserted as source text, which reddens
  # when the literal moves rather than when the behaviour changes.
  param(
    [Parameter(Mandatory)][AllowEmptyString()][string]$RunSourceRevision,
    [Parameter(Mandatory)][AllowNull()]$Record
  )
  if ($Record -and $Record.PSObject.Properties['sourceRevision'] -and $Record.sourceRevision) {
    return [string]$Record.sourceRevision
  }
  return $RunSourceRevision
}

function Resolve-DeployedImageBaseline {
  # Same shape, same seam and the same revision selector as the sticky-kid read above -- an
  # incremental build set is only as trustworthy as the release it claims to be reusing, and
  # `helm get values` with no --revision returns the HIGHEST revision, which after a failed
  # upgrade carries digests the pods never ran.
  #
  # Every failure returns the empty baseline rather than throwing, because an empty baseline
  # means "build everything", which is the behaviour this whole feature is an optimisation of.
  # A missing release, an unreadable history and a release mid-failure must all cost a full
  # build, never a wrong skip.
  param(
    [Parameter(Mandatory)][string]$Release,
    [Parameter(Mandatory)][string]$Namespace,
    [Parameter(Mandatory)][scriptblock]$InvokeHelm
  )
  $planned = Get-DeployedKidHelmCommandPlan -Release $Release -Namespace $Namespace `
    -Revision $DeployedKidRevisionPlaceholder
  $history = & $InvokeHelm $planned.History
  if ([int]$history.ExitCode -ne 0) { return '{"images":{}}' }
  # `Select-LastDeployedRevision` THROWS on an unsettled history, and that refusal is right
  # for the sticky kid: there, guessing retires a live key. Here the caller wants an answer
  # it can fall back from, and "an unsettled release contributes no baseline" IS the safe
  # answer, so the refusal is caught rather than propagated.
  $revision = 0
  try { $revision = Select-LastDeployedRevision -HistoryJson ([string]$history.Output) }
  catch { return '{"images":{}}' }
  if ($revision -le 0) { return '{"images":{}}' }

  $valuesArguments = (Get-DeployedKidHelmCommandPlan -Release $Release -Namespace $Namespace `
      -Revision "$revision").Values
  $values = & $InvokeHelm $valuesArguments
  if ([int]$values.ExitCode -ne 0) { return '{"images":{}}' }
  return Get-DeployedImageBaselineFromValues -ValuesJson ([string]$values.Output)
}
