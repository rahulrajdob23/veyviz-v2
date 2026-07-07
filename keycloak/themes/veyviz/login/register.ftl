<#import "template.ftl" as layout>

<@layout.registrationLayout displayMessage=!messagesPerField.existsError("username","password","password-confirm","email","firstName","lastName") displayInfo=false; section>
  <#if section = "header">
    Create your Veyviz account
  <#elseif section = "form">
    <#if realm.displayName?? && realm.displayName?has_content>
      <#assign tenantName = realm.displayName>
    <#else>
      <#assign tenantName = realm.name>
    </#if>
    <#assign tenantKey = realm.name?lower_case>
    <#assign brandLogo = properties.vvBrandLogo!''>
    <#assign brandLogoVersion = properties.vvBrandLogoVersion!''>
    <#assign faviconVersion = properties.vvFaviconVersion!brandLogoVersion>
    <#assign faviconFile = properties.vvFavicon!"img/favicon.ico">
    <#assign publicLegalPath = properties.vvPublicLegalPath!'/en/legal/docs'>
    <#if faviconFile?starts_with("/") || faviconFile?starts_with("http://") || faviconFile?starts_with("https://")>
      <#assign faviconSrc = faviconFile>
    <#else>
      <#assign faviconSrc = url.resourcesPath + '/' + faviconFile>
    </#if>
    <#if faviconVersion?has_content>
      <#assign faviconSrc = faviconSrc + '?v=' + faviconVersion>
    </#if>
    <div class="vv-auth-shell">
      <div class="vv-auth-hero">
        <div class="vv-hero-brand">
          <#if brandLogo?has_content>
            <#if brandLogo?starts_with("/") || brandLogo?starts_with("http://") || brandLogo?starts_with("https://")>
              <#assign brandLogoSrc = brandLogo>
            <#else>
              <#assign brandLogoSrc = url.resourcesPath + '/' + brandLogo>
            </#if>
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
          Set up your account to access live monitoring, alerts, and operational insights tailored
          to your facility.
        </p>
        <div class="vv-hero-grid">
          <div class="vv-hero-tile">
            <h3>Guided Onboarding</h3>
            <p>Get assigned the right role and tenant policies automatically.</p>
          </div>
          <div class="vv-hero-tile">
            <h3>Secure by Default</h3>
            <p>Step-up verification and MFA are enforced on first sign in.</p>
          </div>
          <div class="vv-hero-tile">
            <h3>Faster Response</h3>
            <p>Be ready to act on alerts from day one.</p>
          </div>
        </div>
      </div>
      <div class="vv-auth-panel">
        <div class="vv-auth-card">
          <div class="vv-auth-heading">
            <h1>Create your account</h1>
            <p>Join the ${tenantName} security team on Veyviz.</p>
          </div>
          <form id="kc-register-form" class="vv-form" action="${url.registrationAction}" method="post">
            <div class="vv-field">
              <label for="firstName">${msg("firstName")}</label>
              <input
                tabindex="1"
                id="firstName"
                name="firstName"
                type="text"
                value="${(register.formData.firstName!'')}"
                required
              />
            </div>
            <div class="vv-field">
              <label for="lastName">${msg("lastName")}</label>
              <input
                tabindex="2"
                id="lastName"
                name="lastName"
                type="text"
                value="${(register.formData.lastName!'')}"
                required
              />
            </div>
            <div class="vv-field">
              <label for="email">${msg("email")}</label>
              <input
                tabindex="3"
                id="email"
                name="email"
                type="email"
                autocomplete="email"
                value="${(register.formData.email!'')}"
                required
              />
            </div>
            <#if !realm.registrationEmailAsUsername>
              <div class="vv-field">
                <label for="username">${msg("username")}</label>
                <input
                  tabindex="4"
                  id="username"
                  name="username"
                  type="text"
                  autocomplete="username"
                  value="${(register.formData.username!'')}"
                  required
                />
              </div>
            </#if>
            <div class="vv-field">
              <label for="password">${msg("password")}</label>
              <input
                tabindex="5"
                id="password"
                name="password"
                type="password"
                autocomplete="new-password"
                required
              />
            </div>
            <div class="vv-field">
              <label for="password-confirm">${msg("passwordConfirm")}</label>
              <input
                tabindex="6"
                id="password-confirm"
                name="password-confirm"
                type="password"
                autocomplete="new-password"
                required
              />
            </div>
            <#if recaptchaRequired?? && recaptchaRequired>
              <div class="vv-field vv-captcha">
                <div class="g-recaptcha" data-sitekey="${recaptchaSiteKey}"></div>
              </div>
            </#if>
            <div class="vv-actions">
              <button tabindex="7" type="submit">
                ${msg("doRegister")}
              </button>
            </div>
            <div class="vv-links">
              <a class="vv-link" href="${url.loginUrl}">${msg("backToLogin")}</a>
            </div>
            <div class="vv-legal-links" aria-label="Legal documents">
              <a class="vv-link" href="${publicLegalPath}?document=terms_and_conditions">Terms</a>
              <a class="vv-link" href="${publicLegalPath}?document=privacy_policy">Privacy</a>
              <a class="vv-link" href="${publicLegalPath}?document=ai_acceptable_use_policy">AI Acceptable Use</a>
            </div>
          </form>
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
        })();
      </script>
    </div>
  <#elseif section = "scripts">
    <#if recaptchaRequired?? && recaptchaRequired>
      <script src="https://www.google.com/recaptcha/api.js" async defer></script>
    </#if>
  </#if>
</@layout.registrationLayout>
