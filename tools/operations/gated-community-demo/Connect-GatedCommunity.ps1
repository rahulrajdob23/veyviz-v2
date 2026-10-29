# Operator client only: normal HTTPS sign-in; credentials/cookies remain in memory.
Set-StrictMode -Version Latest
$script:DemoOrigin = 'https://staging.veyviz.com'
function Connect-GatedCommunity {
    param([string]$CredentialPath = 'C:\secure\Credentials\staging-creds.txt')
    $text = [IO.File]::ReadAllText($CredentialPath)
    $parts = [regex]::Split($text, '(?im)^\s*Tenant\s*:\s*Gated Community\s*\r?$')
    if ($parts.Count -ne 2) { throw 'Exactly one Gated Community credential section required.' }
    $section = ([regex]::Split($parts[1], '(?im)^\s*Tenant\s*:'))[0]
    $userMatch = [regex]::Match($section, '(?im)^\s*username\s*:\s*(.+)$')
    $passMatch = [regex]::Match($section, '(?im)^\s*password\s*:\s*(.+)$')
    if (-not $userMatch.Success -or -not $passMatch.Success -or $section.Substring(0,$userMatch.Index) -notmatch '(?i)admin') { throw 'Admin credential section missing.' }
    $script:DemoWebSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $cookie = New-Object Net.Cookie('vv_tenant','gated-community','/','staging.veyviz.com')
    $cookie.Secure = $true
    $script:DemoWebSession.Cookies.Add($cookie)
    try {
        $csrf = Invoke-RestMethod -Uri "$script:DemoOrigin/api/auth/csrf" -WebSession $script:DemoWebSession
        $signin = Invoke-WebRequest -UseBasicParsing -Uri "$script:DemoOrigin/api/auth/signin/keycloak?tenant=gated-community" -Method Post -WebSession $script:DemoWebSession -Body @{csrfToken=$csrf.csrfToken;callbackUrl="$script:DemoOrigin/en?siteId=aluva-ekm"}
        $form = [regex]::Match($signin.Content, '(?is)<form\b[^>]*\baction=["'']([^"'']+)["'']')
        if (-not $form.Success) { throw 'Expected secure sign-in form missing.' }
        $action = [Net.WebUtility]::HtmlDecode($form.Groups[1].Value)
        $uri = [uri]$action
        if ($uri.Scheme -cne 'https' -or $uri.Host -cne 'staging.veyviz.com' -or $uri.AbsolutePath -notlike '/keycloak/realms/gated-community/login-actions/*') { throw 'Sign-in destination refused.' }
        $null = Invoke-WebRequest -UseBasicParsing -Uri $action -Method Post -WebSession $script:DemoWebSession -Body @{username=$userMatch.Groups[1].Value.Trim();password=$passMatch.Groups[1].Value.Trim();credentialId=''}
        $session = Invoke-RestMethod -Uri "$script:DemoOrigin/api/auth/session" -WebSession $script:DemoWebSession
        if ($session.tenant -cne 'gated-community' -or @($session.roles) -notcontains 'admin' -or -not $session.subject) { throw 'Authenticated tenant/admin could not be verified.' }
        return $session
    } catch { throw 'Gated Community sign-in failed. No credential or server response was logged.' }
    finally { $text=$null; $section=$null; $parts=$null; $userMatch=$null; $passMatch=$null }
}
function Invoke-GatedCommunityApi {
    param([ValidateSet('GET','POST','PUT','DELETE')][string]$Method='GET',[Parameter(Mandatory)][string]$Path,$Body)
    if (-not $Path.StartsWith('/web-api/') -or $Path.Contains('://') -or $Path.Contains('..')) { throw 'Staging API path refused.' }
    $request = @{Uri=($script:DemoOrigin+$Path);Method=$Method;WebSession=$script:DemoWebSession;Headers=@{Origin=$script:DemoOrigin};TimeoutSec=60}
    if ($null -ne $Body) { $request.ContentType='application/json';$request.Body=($Body | ConvertTo-Json -Depth 40 -Compress) }
    try { Invoke-RestMethod @request }
    catch {
        $status = 'transport'
        if ($_.Exception.Response) { $status=[int]$_.Exception.Response.StatusCode }
        $detail=''
        try {
            $problem=$_.ErrorDetails.Message | ConvertFrom-Json
            if($problem.message -is [string] -and $problem.message.Length -le 500 -and $problem.message -notmatch '(?i)://|bearer|password|secret|token|key='){ $detail=' '+$problem.message }
        } catch {}
        throw "Staging API $Method $Path failed ($status).$detail"
    }
}
