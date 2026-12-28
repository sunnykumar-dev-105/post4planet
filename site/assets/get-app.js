// "Get the app" helpers for the project website. No tracking, no third-party code.
// 1. Android: asks the GitHub Releases API whether a published release with APK files exists.
//    Only then does the download button link to an APK; otherwise it says plainly that there is
//    no release yet. Draft releases and expiring CI artifacts are never linked.
// 2. Web app install: opens the instructions that match this browser.
(function () {
  'use strict';
  var root = document.querySelector('[data-github-repo]');
  if (!root) return;
  var repo = root.getAttribute('data-github-repo');
  var status = document.getElementById('android-status');
  var buttons = document.querySelectorAll('[data-android-download]');

  function setButtons(href, label, available) {
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      b.setAttribute('href', href);
      b.textContent = label;
      b.classList.toggle('unavailable', !available);
    }
  }

  function mib(bytes) { return (bytes / 1048576).toFixed(1) + ' MiB'; }

  function show(release) {
    var apks = (release.assets || []).filter(function (a) { return /\.apk$/i.test(a.name); });
    if (!apks.length) return none();
    var main = apks.filter(function (a) { return /arm64-v8a/.test(a.name); })[0] || apks[0];
    setButtons(main.browser_download_url, 'Download Android App (' + mib(main.size) + ')', true);
    if (!status) return;
    status.textContent = '';
    var p = document.createElement('p');
    p.textContent = 'Release ' + release.tag_name + ', published ' + new Date(release.published_at).toLocaleDateString() + '. Signed APKs:';
    status.appendChild(p);
    var ul = document.createElement('ul');
    ul.className = 'tight';
    apks.forEach(function (a) {
      var li = document.createElement('li');
      var link = document.createElement('a');
      link.href = a.browser_download_url;
      link.textContent = a.name;
      li.appendChild(link);
      li.appendChild(document.createTextNode(' · ' + mib(a.size)));
      ul.appendChild(li);
    });
    status.appendChild(ul);
    var notes = document.createElement('p');
    notes.className = 'note';
    notes.appendChild(document.createTextNode('Most phones need arm64-v8a. Checksums and notes: '));
    var rel = document.createElement('a');
    rel.href = release.html_url;
    rel.textContent = 'release page';
    notes.appendChild(rel);
    notes.appendChild(document.createTextNode('.'));
    status.appendChild(notes);
  }

  function none() {
    setButtons('#get-the-app', 'Android App: not released yet', false);
    if (status) { status.textContent = ''; var m = document.createElement('p'); m.textContent = 'There is no signed Android release yet, so there is nothing to download. Publishing needs the owner\u2019s signing key; the app is built and tested but not yet released. Meanwhile, the web app works on Android phones and can be installed from the browser.'; status.appendChild(m); }
  }

  function unknown() {
    setButtons('https://github.com/' + repo + '/releases', 'Android App: check GitHub Releases', false);
    if (status) { status.textContent = ''; var m = document.createElement('p'); m.textContent = 'Could not check GitHub for a release just now. Releases, when there are any, are listed on GitHub.'; status.appendChild(m); }
  }

  if (window.fetch) {
    fetch('https://api.github.com/repos/' + repo + '/releases?per_page=10', { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(function (list) {
        var pick = (list || []).filter(function (r) { return !r.draft && !r.prerelease && (r.assets || []).some(function (a) { return /\.apk$/i.test(a.name); }); })[0];
        if (pick) show(pick); else none();
      })
      .catch(unknown);
  } else {
    unknown();
  }

  // Open the install instructions for this browser.
  var ua = navigator.userAgent;
  var key = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document) ? 'ios'
    : /SamsungBrowser/.test(ua) ? 'samsung'
    : /Android/.test(ua) ? 'android'
    : /Edg\//.test(ua) ? 'edge'
    : /Firefox\//.test(ua) ? 'firefox'
    : /Chrome\//.test(ua) ? 'chrome'
    : /Safari\//.test(ua) ? 'safari' : '';
  var d = key && document.querySelector('details[data-browser~="' + key + '"]');
  if (d) {
    d.open = true;
    var s = d.querySelector('summary');
    if (s) s.insertAdjacentHTML('beforeend', ' <span class="you">your browser</span>');
  }
})();
