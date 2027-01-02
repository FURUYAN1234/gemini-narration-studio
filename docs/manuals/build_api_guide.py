from pathlib import Path
import os,json,hashlib
from xml.sax.saxutils import escape
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph,Table,TableStyle
from pypdf import PdfReader
import pypdfium2 as pdfium
import pdfplumber
from PIL import Image
ROOT=Path(__file__).resolve().parents[2]
DATA=json.loads(Path(__file__).with_name('api_guide_content.json').read_text(encoding='utf-8'))
OUT=Path(os.environ['APP_MANUAL_OUTPUT']);OUT.mkdir(parents=True,exist_ok=True)
RENDER=OUT/'renders';RENDER.mkdir(exist_ok=True)
pdfmetrics.registerFont(TTFont('JP','C:/Windows/Fonts/BIZ-UDGothicR.ttc',subfontIndex=0))
pdfmetrics.registerFont(TTFont('JPB','C:/Windows/Fonts/BIZ-UDGothicB.ttc',subfontIndex=0))
pdfmetrics.registerFontFamily('JP',normal='JP',bold='JPB')
W,H=A4;M=45;CW=W-2*M;INK=HexColor('#17354a');TEAL=HexColor('#087c86');DARK=HexColor('#094252');MINT=HexColor('#8fd7db')
styles={
 'text':ParagraphStyle('text',fontName='JP',fontSize=10.5,leading=17.5,textColor=INK,wordWrap='CJK'),
 'small':ParagraphStyle('small',fontName='JP',fontSize=9,leading=14.5,textColor=TEAL,wordWrap='CJK'),
 'caption':ParagraphStyle('caption',fontName='JP',fontSize=9.5,leading=14,textColor=INK,wordWrap='CJK'),
 'heading':ParagraphStyle('heading',fontName='JPB',fontSize=13,leading=20,textColor=TEAL,wordWrap='CJK'),
 'cell':ParagraphStyle('cell',fontName='JP',fontSize=10,leading=16.5,textColor=INK,wordWrap='CJK'),
}
def para(text,style='text'):return Paragraph(escape(text).replace('\n','<br/>'),styles[style])
def build(kind):
 pages=DATA[kind]
 labels={'manual':'操作ガイド','api':'API設定ガイド','openai':'OpenAI制作マニュアル'}
 suffixes={'manual':'-guide.pdf','api':'-api-guide.pdf','openai':'-openai-guide.pdf'}
 title=DATA['app']+' v'+DATA['version']+' '+labels[kind]
 p=OUT/(DATA['stem']+suffixes[kind])
 c=canvas.Canvas(str(p),pagesize=A4);c.setTitle(title);c.setAuthor(DATA['app']);layout=[]
 for i,page in enumerate(pages,1):
  banner=page.get('banner')
  if banner:
   bh=124
   c.setFillColor(DARK);c.rect(0,H-bh,W,bh,fill=1,stroke=0)
   c.setFillColor(MINT);c.setFont('JPB',8.5);c.drawString(M,H-34,banner['kicker'])
   c.setFillColor(HexColor('#ffffff'));c.setFont('JPB',20);c.drawString(M,H-68,banner['title'])
   c.setFillColor(HexColor('#d7edf0'));c.setFont('JP',10);c.drawString(M,H-96,banner['subtitle'])
   y=H-bh-22
  else:
   c.setFillColor(TEAL);c.rect(0,H-6,W,6,fill=1,stroke=0);c.setFont('JPB',9);c.drawString(M,H-34,DATA['app']+' | '+labels[kind]);y=H-64
   for text,style,gap in [(page['title'],'heading',10),(page['lead'],'small',18)]:
    o=para(text,style);h=o.wrap(CW,H)[1];o.drawOn(c,M,y-h);y-=h+gap
  for b in page['blocks']:
   typ=b[0]
   if typ=='rows':
    o=Table([[para(x,'cell') for x in row] for row in b[1]],colWidths=[CW*.43,CW*.57]);o.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),HexColor('#dff0f0')),('LINEBELOW',(0,0),(-1,-1),.5,HexColor('#c6d9df')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),9),('RIGHTPADDING',(0,0),(-1,-1),9),('TOPPADDING',(0,0),(-1,-1),9),('BOTTOMPADDING',(0,0),(-1,-1),9)]));h=o.wrap(CW,H)[1];o.drawOn(c,M,y-h);y-=h+16
   elif typ=='box':
    o=para(b[1]);h=o.wrap(CW-24,H)[1];c.setFillColor(HexColor('#edf6f6'));c.roundRect(M,y-h-20,CW,h+20,7,fill=1,stroke=0);o.drawOn(c,M+12,y-h-10);y-=h+34
   elif typ=='gallery':
    spec=b[1];src=Image.open(ROOT/spec['source']).convert('RGB');tw=src.width//spec['cols'];th=src.height//spec['rows']
    gap_x=14;col_w=(CW-gap_x)/2;img_h=col_w*9/16
    items=spec['items']
    for r in range(0,len(items),2):
     row_items=items[r:r+2];cap_h=0
     for j,item in enumerate(row_items):
      x=M+j*(col_w+gap_x)
      tile=src.crop((item['col']*tw,item['row']*th,(item['col']+1)*tw,(item['row']+1)*th))
      c.drawImage(ImageReader(tile),x,y-img_h,width=col_w,height=img_h,preserveAspectRatio=False,mask='auto')
      c.setStrokeColor(HexColor('#c6d9df'));c.setLineWidth(.5);c.rect(x,y-img_h,col_w,img_h,fill=0,stroke=1)
      co=para(item['caption'],'caption');ch=co.wrap(col_w,H)[1];co.drawOn(c,x,y-img_h-6-ch);cap_h=max(cap_h,ch)
     y-=img_h+cap_h+18
   else:
    o=para(b[1]+(' →' if typ=='link' else ''),'small' if typ=='link' else typ if typ in styles else 'text');h=o.wrap(CW,H)[1];o.drawOn(c,M,y-h)
    if typ=='link':c.linkURL(b[2],(M,y-h,M+CW,y),relative=0,thickness=0)
    y-=h+(7 if typ=='link' else 7 if typ=='heading' else 12)
  assert y>=54,(title,i,y)
  c.setFillColor(INK);c.setFont('JP',8);c.drawString(M,31,'v'+DATA['version']+'対応 | '+DATA.get('date','2026年12月31日')+' | A4 日本語版');c.drawRightString(W-M,31,f'{i:02d} / {len(pages):02d}');layout.append({'page':i,'bottom_y':round(y,1)});c.showPage()
 c.save();return p,layout
def verify(p,layout):
 r=PdfReader(p);assert len(r.pages)==len(layout);text='\n'.join(pg.extract_text() for pg in r.pages);assert DATA['version'] in text
 with pdfplumber.open(p) as book:
  for pg in book.pages:
   assert abs(pg.width-W)<1 and abs(pg.height-H)<1
   assert all(30<=ch['x0'] and ch['x1']<=W-30 and ch['top']>=0 and ch['bottom']<=H for ch in pg.chars)
 links=[]
 for pg in r.pages:
  for a in pg.get('/Annots',[]):
   url=a.get_object().get('/A',{}).get('/URI')
   if url:assert str(url).startswith('https://');links.append(str(url))
 doc=pdfium.PdfDocument(p);renders=[]
 for i,pg in enumerate(doc,1):
  png=RENDER/(p.stem+f'-{i:02d}.png');pg.render(scale=1.25).to_pil().save(png);renders.append(png)
 for start in range(0,len(renders),4):
  sheet=Image.new('RGB',(1000,1420),'#dce6e8')
  for j,f in enumerate(renders[start:start+4]):
   im=Image.open(f).convert('RGB');im.thumbnail((500,707));sheet.paste(im,((j%2)*500,(j//2)*710))
  sheet.save(RENDER/(p.stem+f'-sheet-{start//4+1}.png'))
 doc.close()
 return {'filename':p.name,'version':DATA['version'],'pages':len(layout),'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'links':links,'layout':layout,'bounds':'pass','visual':'pending'}
if __name__=='__main__':
 reports=[verify(*build(kind)) for kind in ['api','openai']];(OUT/'manual-qa.json').write_text(json.dumps(reports,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps(reports,ensure_ascii=False))
