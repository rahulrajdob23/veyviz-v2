# Decides the `create_global_edge` value the Foundation plan is built with.
#
# It lives in its own file for the same reason `operator-assertion-rotation.ps1` does: the
# deploy orchestrator is a SCRIPT that runs on load, so nothing defined inside it can be
# called from a test, and its -DryRun path returns before the decision is reached. A
# function that returned a constant here would keep every gate green.
#
# WHAT A WRONG ANSWER COSTS, measured on the real staging cell rather than reasoned about:
# `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json` sets
# `create_global_edge: true`, but the Foundation phase used to override it with
# `-var=create_global_edge=false` unconditionally. `deploy/terraform/envs/prod/main.tf`
# gates the module on `count = var.create_global_edge ? 1 : 0`, so planning Foundation
# against a state that ALREADY holds `module.global_edge` puts that module at count 0 and
# lands every edge resource in the destroy set. That is what produced
# `Plan: 8 to add, 0 to change, 34 to destroy` -- both global addresses, the forwarding
# rules, the certificates, the trust config and all ten backend services, i.e. the entire
# public front door. The plan was never applied. Re-planning by hand with the
# configuration's own value returned 10 to add, 0 to change, 7 to destroy, and the 7 were
# `deletion_policy = "ABANDON"` secret versions dropped from state, not deleted in GCP.
#
# The override is nonetheless CORRECT on a greenfield cell, and that is why it is not simply
# deleted: the phase split exists because Foundation must land before the DNS records and
# certificates the Edge phase needs. On a fresh project nothing exists to destroy, so
# `false` costs nothing and buys the ordering.
#
# So the discriminator is "does this state already contain module.global_edge", NOT "which
# phase is this". Fresh state -> false, greenfield behaviour unchanged. Populated state ->
# whatever the state says, so Foundation stops proposing to demolish an edge it does not own.

# One place builds the argument vector, because the -DryRun rehearsal PRINTS this command
# and the -Execute run ISSUES it. Two independent literals is how a rehearsal starts
# rehearsing a different run.
function Get-GlobalEdgeStateListArguments {
  param([Parameter(Mandatory)][string]$TerraformDir)
  return , @("-chdir=$TerraformDir", 'state', 'list')
}

# Every line `terraform state list` prints is a resource address: an identifier, then at
# least one `.name` segment or `[index]` key. Nothing else is a valid address, so anything
# else is output this function does not understand.
#
# It is anchored with `\z`, not `$`, for the reason the rotation grammar is: PowerShell/.NET
# `$` matches BEFORE one final newline, so `^...$` would accept a trailing-newline line and
# the "a line is exactly an address" sentence would be false. Do not "simplify" it back.
$TerraformStateAddressPattern = '^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z_][A-Za-z0-9_-]*|\[[^\]]*\])+\z'

# `module.global_edge`, `module.global_edge[0].…` and `module.global_edge.…` all count.
# `module.global_edge_extra.…` does NOT -- the character after the name must end the name.
$GlobalEdgeStateAddressPattern = '^module\.global_edge(\.|\[|\z)'

function Test-TerraformStateHoldsGlobalEdge {
  # EMPTY OUTPUT IS A REAL ANSWER, and it is the greenfield one: `terraform state list`
  # against a state with nothing in it exits 0 and prints nothing. That returns $false and
  # the Foundation plan is built exactly as it was before this function existed.
  #
  # EVERY OTHER SHAPE THROWS, and that direction is the whole point. The failure this
  # guards is not "wrong answer" in general -- it is one specific wrong answer. Degrading
  # unreadable output into "no edge here, plan false" reproduces the 34-destroy plan from a
  # run that looks like it worked. Refusing costs an operator one explicit re-run against a
  # state they can read; the alternative costs the public front door.
  #
  # So the scan does not stop at the first match: an unparseable line refuses whether or not
  # the edge was already found above it.
  param([Parameter(Mandatory)][AllowEmptyString()][string]$StateListOutput)
  $found = $false
  foreach ($rawLine in ($StateListOutput -split "`r?`n")) {
    $line = $rawLine.Trim()
    if (-not $line) { continue }
    if ($line -notmatch $TerraformStateAddressPattern) {
      throw ("terraform state list returned a line that is not a resource address: '" +
        $line + "'. Refusing to decide create_global_edge from output this does not " +
        'understand -- reading it as "no edge" would plan the destruction of an edge that ' +
        'may exist. Check the backend the working directory is initialised against, then ' +
        're-run this phase.')
    }
    if ($line -match $GlobalEdgeStateAddressPattern) { $found = $true }
  }
  return $found
}

function Resolve-FoundationCreateGlobalEdge {
  # The composition, kept here rather than in the orchestrator for the reason at the top of
  # this file: the orchestrator's body runs on load, so a wrapper there that ignored the
  # exit code, read a different directory, or returned a constant would keep every gate
  # green while shipping the destructive plan the parser exists to prevent.
  #
  # $InvokeTerraform is the only impure part. It takes the argument vector and returns an
  # object with .ExitCode and .Output (stdout joined into one string). The orchestrator
  # passes the real terraform; the node suite passes a fake that records what it was called
  # with and hands back canned `state list` output.
  #
  # A NON-ZERO EXIT REFUSES, and it does not fall back. `terraform state list` fails when the
  # working directory is initialised against another backend, when credentials are missing,
  # and when the state is locked -- every one of which is a state this cannot see into. The
  # empty-output "no edge" answer is only correct when terraform SUCCEEDED and found nothing.
  param(
    [Parameter(Mandatory)][string]$TerraformDir,
    [Parameter(Mandatory)][scriptblock]$InvokeTerraform
  )
  $result = & $InvokeTerraform (Get-GlobalEdgeStateListArguments -TerraformDir $TerraformDir)
  if ([int]$result.ExitCode -ne 0) {
    throw ("terraform state list failed (exit $([int]$result.ExitCode)), so whether this " +
      'cell already has a global edge is unknown. Refusing to plan create_global_edge=false ' +
      'on an unknown state -- that is the value that destroys an existing edge. Confirm the ' +
      'working directory is initialised against the intended backend and re-run this phase.')
  }
  return Test-TerraformStateHoldsGlobalEdge -StateListOutput ([string]$result.Output)
}

# What the rehearsal prints where the run puts the resolved value. A -DryRun has no state to
# read -- it initialises no backend and issues no terraform command -- so printing `false`
# there would rehearse the destructive plan, and printing `true` would rehearse a plan a
# greenfield run never builds. Neither is a guess worth making, so the placeholder says
# plainly where the value comes from.
$GlobalEdgeFromStatePlaceholder = '<from-terraform-state>'
