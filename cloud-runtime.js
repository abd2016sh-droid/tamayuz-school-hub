/**
 * cloud-runtime.js — موقع بصمة دعم التميز المدرسي
 *
 * نهج المصادقة (نفس موقع المتكاملة):
 *   - المشرف: يدخل الرمز admin2026 في صفحة /admin
 *   - المدرسة: تفتح رابط /school/{رقمها الوزاري} وتُدخل الرقم الوزاري رمزاً للوصول
 *   - الجلسة: محفوظة في sessionStorage، لا تتطلب إعادة الإدخال في نفس التبويب
 *
 * الاتصال بالخادم: كل الطلبات تمر عبر TAMAYUZ_API_BASE (Cloudflare Worker)
 * مع Authorization: Bearer <token>
 */
(function () {
  /* ── ثوابت ── */
  const API_BASE = window.__TAMAYUZ_API_BASE__ || 'https://tamayuz-api.abd-2016-sh.workers.dev';
  const SESSION_KEY = 'tamayuz-session-v1';

  /* ── عناصر الواجهة ── */
  const overlay = document.getElementById('cloudAccess');
  const statusEl = document.getElementById('cloudStatus');

  /* ── حالة الجلسة ── */
  let currentToken = '';
  let currentRole = '';
  let currentSchoolId = '';
  let cloudReady = false;

  /* ── كشف المسار ── */
  const routeMinisterial = (() => {
    const match = location.pathname.match(/\/school\/([^/?#]+)\/?$/);
    if (!match) return '';
    try {
      return decodeURIComponent(match[1])
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    } catch { return ''; }
  })();

  const adminEntry = location.pathname.replace(/\/+$/, '').endsWith('/admin');

  /* ── API helper ── */
  function api(path, options = {}) {
    const url = API_BASE.replace(/\/$/, '') + '/api/' + path.replace(/^\//, '');
    const headers = {
      Authorization: 'Bearer ' + currentToken,
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    };
    return fetch(url, { ...options, headers, cache: 'no-store' }).then(async r => {
      const data = r.headers.get('content-type')?.includes('application/json')
        ? await r.json() : r;
      if (!r.ok) throw Object.assign(new Error(data?.error || 'تعذر إكمال الطلب'), { status: r.status });
      return data;
    });
  }

  /* ── تحميل الجلسة المحفوظة ── */
  function loadSavedSession() {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); }
    catch { return null; }
  }

  function saveSession(token, role, schoolId) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, role, schoolId }));
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
    currentToken = '';
    currentRole = '';
    currentSchoolId = '';
    cloudReady = false;
  }

  /* ── واجهة إدخال الرمز ── */
  function showAccessPrompt(ministerialNumber, isAdmin) {
    if (!overlay) return;
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="access-box" dir="rtl">
        <h2>${isAdmin ? 'دخول المشرف' : 'دخول المدرسة'}</h2>
        <p id="accessHint" class="hint">
          ${isAdmin
            ? 'أدخل رمز دخول المشرف للوصول إلى لوحة التحكم.'
            : 'أدخل الرقم الوزاري للمدرسة رمزَ وصولٍ لها.'}
        </p>
        <input id="accessTokenInput" type="password" autocomplete="current-password"
               placeholder="${isAdmin ? 'رمز المشرف' : 'الرقم الوزاري'}"
               inputmode="${isAdmin ? 'text' : 'numeric'}" dir="ltr" style="width:100%">
        <div id="accessError" class="error" aria-live="polite" hidden></div>
        <button id="accessSubmit" type="button" class="primary" style="width:100%;margin-top:.75rem">دخول</button>
      </div>`;

    const input = document.getElementById('accessTokenInput');
    const submitBtn = document.getElementById('accessSubmit');
    const errorEl = document.getElementById('accessError');

    function showError(msg) {
      if (errorEl) { errorEl.textContent = msg; errorEl.hidden = false; }
    }

    async function submitToken() {
      const token = input.value.trim();
      if (!token) { showError('أدخل الرمز'); return; }
      submitBtn.disabled = true;
      submitBtn.textContent = 'جارٍ التحقق…';
      try {
        const expectedRole = isAdmin ? 'admin' : 'school';
        const body = { token, expectedRole };
        if (!isAdmin) body.ministerialNumber = ministerialNumber;

        const url = API_BASE.replace(/\/$/, '') + '/api/access';
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'رمز غير صحيح');

        currentToken = token;
        currentRole = data.role;
        currentSchoolId = data.schoolId || '';
        saveSession(currentToken, currentRole, currentSchoolId);
        overlay.hidden = true;
        await bootApp();
      } catch (e) {
        showError(e.message);
        submitBtn.disabled = false;
        submitBtn.textContent = 'دخول';
      }
    }

    submitBtn.addEventListener('click', submitToken);
    input.addEventListener('keydown', e => e.key === 'Enter' && submitToken());
    input.focus();
  }

  /* ── التحقق من الجلسة المحفوظة ── */
  async function verifyAndBoot() {
    const saved = loadSavedSession();
    if (saved?.token) {
      currentToken = saved.token;
      try {
        const url = API_BASE.replace(/\/$/, '') + '/api/session';
        const res = await fetch(url, {
          headers: { Authorization: 'Bearer ' + currentToken },
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          currentRole = data.role;
          currentSchoolId = data.schoolId || '';
          saveSession(currentToken, currentRole, currentSchoolId);
          if (overlay) overlay.hidden = true;
          await bootApp();
          return;
        }
      } catch { /* سقطت الجلسة */ }
      clearSession();
    }

    // لا جلسة محفوظة — اعرض شاشة الدخول
    if (overlay) overlay.hidden = false;
    showAccessPrompt(routeMinisterial, adminEntry || !routeMinisterial);
  }

  /* ── تشغيل التطبيق بعد المصادقة ── */
  async function bootApp() {
    cloudReady = true;

    // أعط كود التطبيق الرئيسي المتغيرات التي يحتاجها
    window.__TAMAYUZ_SESSION__ = {
      role: currentRole,
      schoolId: currentSchoolId,
      token: currentToken,
      apiCall: api,
      logout: logout,
    };

    // إظهار الصفحة الرئيسية للمشرف، أو فتح مدرسة
    if (currentRole === 'admin') {
      document.getElementById('adminBadge').hidden = false;
      document.getElementById('topPagesNav').hidden = false;
      showHomeView();
    } else if (currentRole === 'school') { 
      document.getElementById('topPagesNav').hidden = true;
      openSchool(currentSchoolId);
    }
  }

  /* ── تسجيل الخروج ── */
  function logout() {
    clearSession();
    if (routeMinisterial) {
      location.reload();
    } else {
      location.href = adminEntry ? location.pathname : '/';
    }
  }

  // اجعل logout متاحاً عالمياً
  window.tamayuzLogout = logout;

  /* ── بدء التشغيل ── */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', verifyAndBoot);
  } else {
    verifyAndBoot();
  }

})();
