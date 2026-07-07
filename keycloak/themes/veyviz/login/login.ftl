<#import "template.ftl" as layout>

<@layout.registrationLayout displayMessage=!messagesPerField.existsError("username","password") displayInfo=false; section>
  <#if section = "header">
    Veyviz secure sign in
  <#elseif section = "form">
    <#if realm.displayName?? && realm.displayName?has_content>
      <#assign tenantName = realm.displayName>
    <#else>
      <#assign tenantName = realm.name>
    </#if>
    <#assign brandLogo = properties.vvBrandLogo!''>
    <#assign brandLogoVersion = properties.vvBrandLogoVersion!''>
    <#assign faviconVersion = properties.vvFaviconVersion!brandLogoVersion>
    <#assign faviconFile = properties.vvFavicon!"img/favicon.ico">
    <#assign publicLegalPath = properties.vvPublicLegalPath!'/en/legal/docs'>
    <#assign brandLogoSrc = ''>
    <#if faviconFile?starts_with("/") || faviconFile?starts_with("http://") || faviconFile?starts_with("https://")>
      <#assign faviconSrc = faviconFile>
    <#else>
      <#assign faviconSrc = url.resourcesPath + '/' + faviconFile>
    </#if>
    <#if faviconVersion?has_content>
      <#assign faviconSrc = faviconSrc + '?v=' + faviconVersion>
    </#if>
    <#if brandLogo?has_content>
      <#if brandLogo?starts_with("/") || brandLogo?starts_with("http://") || brandLogo?starts_with("https://")>
        <#assign brandLogoSrc = brandLogo>
      <#else>
        <#assign brandLogoSrc = url.resourcesPath + '/' + brandLogo>
      </#if>
      <#if brandLogoVersion?has_content>
        <#assign brandLogoSrc = brandLogoSrc + '?v=' + brandLogoVersion>
      </#if>
    </#if>
    <div class="vv-auth-shell">
      <div class="vv-auth-hero">
        <div class="vv-hero-lockup">
          <div class="vv-hero-brand">
            <#if brandLogoSrc?has_content>
              <img class="vv-brand-wordmark" src="${brandLogoSrc}" alt="Veyviz" />
            <#else>
              <div class="vv-brand-fallback">VEYVIZ</div>
            </#if>
          </div>
          <div class="vv-hero-subbrand">
            <span class="vv-hero-subbrand-primary">Hub</span>
            <span class="vv-hero-subbrand-secondary">Operations</span>
          </div>
          <div class="vv-hero-subtitle">Unified Security Intelligence</div>
        </div>
        <p class="vv-hero-copy">
          Command center for real-time security intelligence. Monitor live feeds, collaborate on
          incidents, and keep every entry point covered.
        </p>
        <div class="vv-hero-grid">
          <div class="vv-hero-tile">
            <div class="vv-hero-tile-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <path d="M3 12h4l2.4-6 4.2 12 2.4-6H21" />
              </svg>
            </div>
            <h3>Live Situational Awareness</h3>
            <p>Instant occupancy, alerts, and device health in one place.</p>
          </div>
          <div class="vv-hero-tile">
            <div class="vv-hero-tile-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <rect x="5" y="10" width="14" height="10" rx="2" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" />
              </svg>
            </div>
            <h3>Trusted Access</h3>
            <p>Role-based controls and MFA requirements to protect assets.</p>
          </div>
          <div class="vv-hero-tile">
            <div class="vv-hero-tile-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <path d="M7 5h10" />
                <path d="M9 3v4" />
                <path d="M15 3v4" />
                <rect x="5" y="5" width="14" height="16" rx="2" />
                <path d="m9 14 2 2 4-4" />
              </svg>
            </div>
            <h3>Audit Ready</h3>
            <p>Built-in activity history for compliance and investigations.</p>
          </div>
        </div>
      </div>
      <div class="vv-auth-panel">
        <div class="vv-auth-card">
          <div class="vv-auth-heading">
            <div class="vv-workspace-name">${tenantName}</div>
            <h1>Welcome back</h1>
            <p>Sign in with your corporate credentials to continue.</p>
          </div>
          <form id="kc-form-login" class="vv-form" action="${url.loginAction}" method="post" autocomplete="on">
            <#if message?has_content>
              <div class="vv-alert vv-alert-${message.type!'info'}" role="alert">
                ${message.summary}
              </div>
            </#if>
            <div class="vv-field">
              <label for="username">${msg("usernameOrEmail")}</label>
              <input
                tabindex="1"
                id="username"
                name="username"
                type="text"
                autocomplete="username"
                value="${(login.username!'')}"
                placeholder="name@company.com"
                required
              />
            </div>
            <div class="vv-field vv-password-field">
              <div class="vv-field-header">
                <label for="password">${msg("password")}</label>
              </div>
              <div class="vv-password-input">
                <input
                  tabindex="2"
                  id="password"
                  name="password"
                  type="password"
                  autocomplete="current-password"
                  required
                />
                <span
                  class="vv-password-toggle"
                  data-target="password"
                  role="button"
                  tabindex="0"
                  aria-label="Toggle password visibility"
                >
                  <span class="vv-eye vv-eye-open" aria-hidden="true">
                    <svg viewBox="0 0 24 24" focusable="false">
                      <path
                        d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                      />
                      <circle cx="12" cy="12" r="3.5" fill="none" stroke="currentColor" stroke-width="1.6" />
                    </svg>
                  </span>
                  <span class="vv-eye vv-eye-closed" aria-hidden="true">
                    <svg viewBox="0 0 24 24" focusable="false">
                      <path
                        d="M4.5 5.5l15 15"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                        stroke-linecap="round"
                      />
                      <path
                        d="M3 12s3.6-6 9-6c2.2 0 4.1.6 5.7 1.4M21 12s-3.6 6-9 6c-2.2 0-4.1-.6-5.7-1.4"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                      />
                      <circle cx="12" cy="12" r="3.5" fill="none" stroke="currentColor" stroke-width="1.6" />
                    </svg>
                  </span>
                </span>
              </div>
            </div>
            <#if realm.rememberMe>
              <label class="vv-checkbox" for="rememberMe">
                <input
                  tabindex="3"
                  id="rememberMe"
                  name="rememberMe"
                  type="checkbox"
                  <#if login.rememberMe?? && login.rememberMe>checked</#if>
                />
                <span>${msg("rememberMe")}</span>
              </label>
            </#if>
            <div class="vv-actions">
              <button tabindex="4" type="submit">
                ${msg("doLogIn")}
                <span class="vv-button-arrow" aria-hidden="true">
                  <svg viewBox="0 0 16 16" focusable="false">
                    <path d="M5 3.5 9.5 8 5 12.5" />
                  </svg>
                </span>
              </button>
            </div>
            <div class="vv-links">
              <#if realm.registrationAllowed>
                <a class="vv-link" href="${url.registrationUrl}">${msg("doRegister")}</a>
              </#if>
            </div>
            <div class="vv-legal-links" aria-label="Legal documents">
              <a class="vv-link" href="${publicLegalPath}?document=terms_and_conditions">Terms</a>
              <a class="vv-link" href="${publicLegalPath}?document=privacy_policy">Privacy</a>
              <a class="vv-link" href="${publicLegalPath}?document=ai_acceptable_use_policy">AI Acceptable Use</a>
            </div>
          </form>
          <div class="vv-card-footer">
            <div class="vv-card-footer-divider"></div>
            <div class="vv-card-footer-brand">
              <#if brandLogoSrc?has_content>
                <img class="vv-card-footer-logo" src="${brandLogoSrc}" alt="" />
              <#else>
                <div class="vv-card-footer-fallback">VEYVIZ</div>
              </#if>
              <p>Identity &amp; Access Management</p>
            </div>
          </div>
        </div>
        <div class="vv-auth-footer">
          Protected by Veyviz identity services.
        </div>
      </div>
      <script>
        (function () {
          const faviconHref = '${faviconSrc?js_string}';
          ['icon', 'shortcut icon'].forEach((rel) => {
            let link = document.querySelector('link[rel="' + rel + '"]');
            if (!link) {
              link = document.createElement('link');
              link.setAttribute('rel', rel);
              document.head.appendChild(link);
            }
            link.setAttribute('href', faviconHref);
            link.setAttribute('type', 'image/x-icon');
          });

          const toggles = document.querySelectorAll('.vv-password-toggle');
          toggles.forEach((toggle) => {
            const handleToggle = () => {
              const targetId = toggle.getAttribute('data-target');
              if (!targetId) return;
              const input = document.getElementById(targetId);
              if (!input) return;
              const isPassword = input.getAttribute('type') === 'password';
              input.setAttribute('type', isPassword ? 'text' : 'password');
              toggle.classList.toggle('is-visible', isPassword);
            };

            toggle.addEventListener('click', handleToggle);
            toggle.addEventListener('keydown', (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleToggle();
              }
            });
          });
        })();
      </script>
    </div>
  <#elseif section = "scripts">
  </#if>
</@layout.registrationLayout>
