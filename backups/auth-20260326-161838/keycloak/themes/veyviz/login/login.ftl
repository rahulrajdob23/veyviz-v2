<#import "template.ftl" as layout>

<@layout.registrationLayout displayMessage=!messagesPerField.existsError("username","password") displayInfo=false; section>
  <#if section = "header">
    Sign in to Veyviz
  <#elseif section = "form">
    <#if realm.displayName?? && realm.displayName?has_content>
      <#assign tenantName = realm.displayName>
    <#else>
      <#assign tenantName = realm.name>
    </#if>
    <#assign tenantKey = realm.name?lower_case>
    <#assign brandLogo = properties.vvBrandLogo!''>
    <#assign brandLogoVersion = properties.vvBrandLogoVersion!''>
    <div class="vv-auth-shell">
      <div class="vv-auth-hero">
        <div class="vv-hero-brand">
          <#if brandLogo?has_content>
            <#assign brandLogoSrc = url.resourcesPath + '/' + brandLogo>
            <#if brandLogoVersion?has_content>
              <#assign brandLogoSrc = brandLogoSrc + '?v=' + brandLogoVersion>
            </#if>
            <img class="vv-brand-logo" src="${brandLogoSrc}" alt="Veyviz logo" />
          <#else>
            <svg class="vv-brand-mark" viewBox="0 0 96 96" aria-hidden="true">
              <defs>
                <linearGradient id="vv-brand-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stop-color="#38bdf8" />
                  <stop offset="1" stop-color="#0ea5e9" />
                </linearGradient>
              </defs>
              <rect x="8" y="8" width="80" height="80" rx="20" fill="url(#vv-brand-grad)" />
              <path
                d="M28 36l20 32 20-32"
                fill="none"
                stroke="#0f172a"
                stroke-width="8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </#if>
          <div>
            <div class="vv-hero-title">Veyviz Hub</div>
            <div class="vv-hero-subtitle">Command center for real-time security intelligence</div>
          </div>
        </div>
        <p class="vv-hero-copy">
          Monitor live feeds, collaborate on incidents, and keep every entry point covered with
          a unified operations view.
        </p>
        <div class="vv-hero-grid">
          <div class="vv-hero-tile">
            <h3>Live Situational Awareness</h3>
            <p>Instant occupancy, alerts, and device health in one place.</p>
          </div>
          <div class="vv-hero-tile">
            <h3>Trusted Access</h3>
            <p>Role-based controls and MFA requirements to protect assets.</p>
          </div>
          <div class="vv-hero-tile">
            <h3>Audit Ready</h3>
            <p>Built-in activity history for compliance and investigations.</p>
          </div>
        </div>
      </div>
      <div class="vv-auth-panel">
        <div class="vv-auth-card">
          <div class="vv-auth-heading">
            <h1>Welcome back</h1>
            <p>Sign in with your corporate credentials to continue.</p>
          </div>
          <form id="kc-form-login" class="vv-form" action="${url.loginAction}" method="post">
            <div class="vv-field">
              <label for="username">${msg("usernameOrEmail")}</label>
              <input
                tabindex="1"
                id="username"
                name="username"
                type="text"
                autocomplete="username"
                value="${(login.username!'')}"
                required
              />
            </div>
            <div class="vv-field vv-password-field">
              <label for="password">${msg("password")}</label>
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
            <div class="vv-actions">
              <button tabindex="3" type="submit">
                ${msg("doLogIn")}
              </button>
            </div>
            <div class="vv-links">
              <#if realm.resetPasswordAllowed>
                <a class="vv-link" href="${url.loginResetCredentialsUrl}">${msg("doForgotPassword")}</a>
              </#if>
              <#if realm.registrationAllowed>
                <a class="vv-link" href="${url.registrationUrl}">${msg("doRegister")}</a>
              </#if>
            </div>
          </form>
        </div>
        <div class="vv-auth-footer">
          Protected by Veyviz identity services.
        </div>
      </div>
      <script>
        (function () {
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

