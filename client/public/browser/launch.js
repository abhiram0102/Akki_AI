// Works in both the React dashboard and previously built AKKI shells.
function showBrowser() {
  const slot = document.querySelector("header")
  const existing = document.querySelector("[data-akki-browser]")
  if (existing && existing.parentElement === slot) return
  if (!slot && (location.pathname !== '/login' || !localStorage.getItem('auth_token'))) {
    existing?.remove()
    return
  }
  if (!slot && existing) return
  existing?.remove()
  const link = document.createElement("a")
  link.href = "/browser/index.html"
  link.dataset.akkiBrowser = "true"
  link.style.cssText = "color:#5ce9fc;font:600 12px monospace;border:1px solid #207182;border-radius:8px;padding:7px 10px;background:#06212c"
  link.textContent = "Browser"
  if (!slot) link.style.cssText += ";position:fixed;top:12px;right:12px;z-index:1000"
  ;(slot || document.body).prepend(link)
}
new MutationObserver(showBrowser).observe(document.body,{childList:true,subtree:true})
showBrowser()

function studioLink(){
  const slot=document.querySelector('header')
  if(!slot||slot.querySelector('[data-studio]'))return
  const a=document.createElement('a')
  a.href='/studio/index.html'
  a.dataset.studio='true'
  a.textContent='Studio'
  a.style.cssText='font:600 12px system-ui;text-decoration:none;border:1px solid #625992;border-radius:8px;background:#262541;color:#d7caff;padding:7px 10px'
  slot.prepend(a)
}
new MutationObserver(studioLink).observe(document.body,{childList:true,subtree:true})
studioLink()
