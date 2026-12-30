"""Audit the report layouts. Run from the project root with python -m tools.check_layout."""
from tests.page_bench import serve, open_page, open_tab, set_mode
from tests.synthetic import make_games
import json
from playwright.sync_api import sync_playwright
widths=(320,375,390,430,768,1024,1280,1440,1920)
players={name.lower():make_games(name,300,seed=i)[::-1] for i,name in enumerate(['Daniil','Rival'])}
failures=[]
s,url=serve()
with sync_playwright() as pw:
 b=pw.chromium.launch()
 p,lc=open_page(b,players,width=390,height=844,language='ru',reduced_motion='reduce')
 p.set_default_timeout(16000)
 p.goto(url)
 def assess(name):
  for w in widths:
   p.set_viewport_size(dict(width=w,height=600 if w==320 else 844))
   p.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
   issues=p.evaluate(r"""() => {
    const bad=[];
    if(document.documentElement.scrollWidth>innerWidth+1)bad.push('page-width');
    const nav=$('#nav-toggle'), mode=$('#mode-menu');
    if(nav.offsetWidth && mode.offsetWidth && nav.getBoundingClientRect().right > mode.getBoundingClientRect().left) bad.push('navigation');
    for(const n of document.querySelectorAll('button,.section-head,.tool-control,.card,.dd-value,h2,h3,.tab span,.field-drill,.profile-name,.field-band b,.field-line b,.lab-door,.lab-card')){
      if(!n.offsetWidth || !n.clientWidth)continue;
      if(n.scrollWidth>n.clientWidth+3 || (n.scrollHeight>n.clientHeight+4 && getComputedStyle(n).overflowY==='hidden'))
        bad.push([n.id||n.className||n.tagName,n.textContent.slice(0,18),n.scrollWidth-n.clientWidth,n.scrollHeight-n.clientHeight]);
    }
    if(/\b(?:NaN|undefined|Infinity)\b/.test(document.body.innerText))bad.push('data');
    return bad;
   }""")
   if issues:
    failures.append((name,w,issues))
    print(name,w,json.dumps(issues[:7],ensure_ascii=False),flush=True)
  print('done',name,flush=True)
 for lang in ('ru','en'):
  p.click('[data-lang='+lang+']')
  for theme in ('dark','light'):
   p.evaluate("setTheme('"+theme+"')");assess(lang+' '+theme+' home')
 p.fill('#username','Daniil');p.click('#search-button')
 p.wait_for_function("state.dataset && !$('#search-button').disabled")
 for lang in ('ru','en'):
  p.click('[data-lang='+lang+']')
  for mode in ('simple','advanced'):
   set_mode(p,mode)
   for tab in p.evaluate('tabs'):
    open_tab(p,tab)
    if lang=='ru' and mode=='simple' and tab in ('scout','compare'):
     sel='#scout-name' if tab=='scout' else '#rival'
     p.fill(sel,'Rival');p.press(sel,'Enter');p.wait_for_selector('.duel' if tab=='compare' else '#scout-result .card')
    p.wait_for_function("!document.querySelector('#tab-content .spinner,#lead .spinner')")
    for theme in ('dark','light'):
     p.evaluate("setTheme('"+theme+"')");assess(' '.join([lang,theme,mode,tab]))
 p.click('#lab-open');p.wait_for_selector('#lab-mine-title')
 for game in ('who','me','crime','multi','chain','fly','stream','survival'):
  if p.is_visible('#lab-menu') and not p.is_visible(f'#lab-rank button[data-tool={game}]'):p.click('#lab-menu')
  p.click(f'#lab-rank button[data-tool={game}]')
  assess('lab '+game)
 print('JS errors',p.errors)
 b.close()
s.shutdown()
s.server_close()
if failures or p.errors:raise SystemExit(1)
