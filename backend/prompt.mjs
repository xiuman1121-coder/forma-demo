const clean=value=>String(value||'').trim();

// The Agent owns the image design. Only append a compact, already-bound product
// identity; never turn a discussion revision or a planning item into a new prompt.
export function buildImagePrompt({modelPrompt,productIdentity='',textIntent=null,reflow=false,traceMeta}){
 const prompt=clean(modelPrompt);
 if(!prompt)throw Error('Agent 未提供生图指令，本张图片未生成。');
 const identity=clean(productIdentity);
 const sections=[prompt];
 if(textIntent?.mode==='model_render')sections.push('Agent 指定的图片文字与排版（请逐字呈现，勿自行改写）：\n'+textIntent.content.map(({role,text,layout})=>`${role}「${text}」：${layout}`).join('\n'));
 else if(textIntent?.mode==='preserve'&&reflow)sections.push('保留设计文字的原句、字形风格和颜色，在最终画幅内重新排版，允许调整字号、行距和位置；不得拉伸或挤压字形。');
 else if(textIntent?.mode==='preserve')sections.push('保留原图已有的全部设计文字，包括原句、字形、字号、颜色、排版和位置；不要重写、删除或新增文字。');
 else if(textIntent?.mode==='none')sections.push('本张无额外设计文字；保留商品本身已有的标签文字，不凭空增加标题、卖点或价格。');
 if(identity)sections.push(`必须保持的产品外观事实：${identity}`);
 if(reflow)sections.push('按最终画幅完整重绘与重新排版，商品以原始商品参考为比例依据，版式参考仅提供风格与信息层级；调整各区域位置和留白以适应画幅。不得整体非等比缩放参考图，圆形保持圆形，商品和文字保持自然比例。');
 const finalPrompt=sections.join('\n\n');
 if(finalPrompt.length>6000)throw Error('Agent 生图指令过长，请缩短后重试；本张图片未生成。');
 if(traceMeta&&typeof traceMeta==='object'){
  traceMeta.agentPromptLength=prompt.length;
  traceMeta.productIdentityAppended=!!identity;
  traceMeta.textMode=textIntent?.mode||null;
  traceMeta.finalPromptLength=finalPrompt.length;
 }
 return finalPrompt;
}
