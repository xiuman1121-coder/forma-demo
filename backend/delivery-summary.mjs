// Describe the brief of delivered work, without claiming a visual inspection.
export function deliverySummary(plan,items=plan.items){
 const count=items.length;
 const edit=plan.mode==='edit';
 const kind=edit?'修改版':(plan.deliverySpec?.imageType?.match(/^(?:电商)?(?:主图|详情图|海报|场景图|附图|封面)$/u)?.[0]||'图');
 const lead=edit?`另存了 ${count} 张修改版`:`做了 ${count} 张${kind}`;
 const line=typeof plan.designSummary==='string'?plan.designSummary.trim():'';
 if(items.length===plan.items.length&&line&&line.length<=56&&!/[\n@{}]|已完成|已生成|画布|请稍|保证|完全一致/.test(line)){
  return line.replace(/[。！]+$/u,'')+'。';
 }
 const titles=[...new Set(items.map(item=>String(item.purpose||'')
  .replace(/^(?:电商)?(?:主图|延展图|作品|第)\s*[A-Z一二三四五六七八九十\d]*\s*张?\s*[：:·｜|—-]?\s*/u,'')
  .replace(/[。！]+$/u,'').trim()).filter(t=>t&&t.length<=23&&!/[\n@{}]/.test(t)))];
 const focus=titles.slice(0,3).join('、');
 if(plan.revisionOf){
  if(count===1&&items[0].order)return `第 ${items[0].order} 张补好了，这组图已经齐了。`;
  return `补好了剩下的 ${count} 张，这组图已经齐了。`;
 }
 if(!focus||focus.length>48)return lead+'。';
 const intro=edit?'，这次主要调整了':titles.length===1?'，重点展示了':'，包括';
 return lead+intro+focus+(titles.length>3?'等内容':'')+'。';
}
