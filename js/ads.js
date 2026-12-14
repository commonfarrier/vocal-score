// Ads: a full-screen ad after every Nth completed recording, banners, and opt-in rewarded ads.
//
// The placeholder provider below draws clearly labelled ad slots. To earn real money, replace it
// with a network: Google AdSense / Ad Placement API on the web, or AdMob once the app is wrapped
// for the App Store and Play Store. Each provider only needs the three methods in `placeholder`.

export const AD_EVERY = 3;              // a full-screen ad after every 3rd recording
export const INTERSTITIAL_SECONDS = 5;  // can skip after this
export const REWARDED_SECONDS = 15;     // must finish to earn the reward

/** Pure rule, tested: show an ad on recordings 3, 6, 9… */
export const shouldShowInterstitial = (completed, adFree) => !adFree && completed > 0 && completed % AD_EVERY === 0;

const placeholder = {
  creative(kind) {
    return kind === 'rewarded'
      ? '<strong>Ad placeholder</strong><span>A 15-second rewarded video plays here once an ad network is connected.</span>'
      : '<strong>Ad placeholder</strong><span>A full-screen video or image ad plays here once an ad network is connected.</span>';
  },
  banner() {
    return '<span class="ad-banner__tag">AD</span><span>Banner ad placeholder</span>';
  },
};

export function createAds({ dialog, creativeEl, closeBtn, isAdFree, onRemoveAds, provider = placeholder }) {
  let resolveCurrent = null;
  let timer = null;

  function finish(earned) {
    clearInterval(timer);
    if (dialog.open) dialog.close();
    const r = resolveCurrent;
    resolveCurrent = null;
    r?.(earned);
  }

  dialog.addEventListener('cancel', (e) => e.preventDefault()); // Esc can't skip the countdown
  dialog.querySelector('[data-action="ad-remove"]').addEventListener('click', () => {
    finish(false);
    onRemoveAds();
  });

  function show(kind) {
    const seconds = kind === 'rewarded' ? REWARDED_SECONDS : INTERSTITIAL_SECONDS;
    creativeEl.innerHTML = provider.creative(kind);
    return new Promise((resolve) => {
      resolveCurrent = resolve;
      let left = seconds;
      closeBtn.disabled = true;
      const label = () => kind === 'rewarded' ? `Reward in ${left}` : `Skip in ${left}`;
      closeBtn.textContent = label();
      dialog.showModal();
      clearInterval(timer);
      timer = setInterval(() => {
        left -= 1;
        if (left > 0) { closeBtn.textContent = label(); return; }
        clearInterval(timer);
        closeBtn.disabled = false;
        closeBtn.textContent = kind === 'rewarded' ? 'Claim reward' : 'Close ad';
        closeBtn.focus();
      }, 1000);
      closeBtn.onclick = () => finish(true);
    });
  }

  return {
    /** After a recording finishes. Resolves when the ad (if any) is closed. */
    async afterRecording(completedCount) {
      if (!shouldShowInterstitial(completedCount, isAdFree())) return;
      await show('interstitial');
    },
    /** Opt-in: resolves true if the user watched to the end. */
    rewarded: () => show('rewarded'),
    renderBanners() {
      for (const el of document.querySelectorAll('[data-ad-banner]')) {
        el.hidden = isAdFree();
        if (el.hidden) continue;
        el.innerHTML = `${provider.banner()}<button class="ad-banner__remove" type="button">Remove ads</button>`;
        el.querySelector('button').addEventListener('click', onRemoveAds);
      }
    },
  };
}
