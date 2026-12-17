import { chromium } from '@playwright/test';
const OUT='/tmp/claude-1000/-home-pavlo-WORK-PhD-015-anylanguage/ae2edafb-a16d-450b-9a49-a3da07a66d8d/scratchpad/shots/';
const U='http://localhost:5391';
const only=process.argv[2]?process.argv[2].split(','):null;
const sizes={phone:{width:412,height:915},desk:{width:1440,height:900}};
const word=async p=>{await p.locator('.k-reader .k-tok',{hasText:/^bel$/}).first().click(); await p.waitForTimeout(700);};
const mode=async(p,m)=>{const b=p.getByRole('button',{name:/Reading mode/}); if(await b.count()){await b.first().click(); await p.waitForTimeout(300); await p.getByRole('radio',{name:new RegExp(m)}).first().click();} else {await p.getByRole('radio',{name:new RegExp('^'+m)}).first().click();} await p.waitForTimeout(800);};
const S={
 read:['/'], import_paste:['/import?tab=paste'], import_web:['/import?tab=web'], import_pdf:['/import?tab=pdf'], import_photo:['/import?tab=photo'], import_story:['/import?tab=story'],
 reader_book:['/read/t-utrecht'], reader_book_word:['/read/t-utrecht',word],
 reader_scroll:['/read/t-utrecht',p=>mode(p,'Scroll')], reader_scroll_word:['/read/t-utrecht',async p=>{await mode(p,'Scroll'); await word(p);}],
 reader_gloss:['/read/t-utrecht',p=>mode(p,'Gloss')],
 words:['/words'], words_all:['/words/all'], words_cards:['/words/all?layout=cards'], text_words:['/read/t-utrecht/words'],
 practice:['/practice'], review:['/review'], grammar:['/grammar'], grammar_topic:['/grammar/de-het'],
 exam:['/exam'], courses:['/courses'], talk:['/talk'], progress:['/progress'],
 settings:['/settings'], set_words:['/settings?section=words'], set_reading:['/settings?section=reading'], set_devices:['/settings?section=devices'], set_ai:['/settings?section=ai'], set_data:['/settings?section=data'],
 notfound:['/nope'],
};
const b=await chromium.launch();
for(const scheme of (process.env.DARK?['dark']:['light'])) for(const [sz,vp] of Object.entries(sizes)){
 const ctx=await b.newContext({viewport:vp,deviceScaleFactor:1,colorScheme:scheme,reducedMotion:'reduce',hasTouch:sz==='phone',isMobile:sz==='phone'});
 const p=await ctx.newPage(); await p.clock.setFixedTime(new Date('2026-11-18T13:30:00'));
 await p.addInitScript(()=>{const nl={lang:'nl-NL',name:'Dutch',default:false,localService:true}; if(window.speechSynthesis) window.speechSynthesis.getVoices=()=>[nl];});
 await p.goto(U+'/?demo'); await p.getByText('Demo data').first().waitFor({timeout:60000});
 for(const [n,[url,act]] of Object.entries(S)){ if(only&&!only.includes(n)) continue;
  try{ await p.goto(U+url); await p.waitForTimeout(1500); if(act) await act(p); await p.mouse.move(0,0); await p.screenshot({path:`${OUT}${n}-${sz}-${scheme}.png`}); }catch(e){console.log('FAIL',n,sz,e.message.split('\n')[0]);}
 }
 await ctx.close();
}
await b.close();
