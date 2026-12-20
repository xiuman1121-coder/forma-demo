import {randomUUID} from 'node:crypto';

export const whiteProductGuard='以输入照片为唯一商品依据，优先保真。禁止镜像或改变视角、长宽比、数量、颜色、配件、标签及图案；可见细节与描述冲突时以实物为准。只清理环境和非商品遮挡，不虚构被挡住的标志。白底上必须有自然可辨的柔和投影，紧贴接触处最深，沿背光方向逐渐变浅、变虚，平滑融入白色，投影必须在画内完全淡出，边缘留白，避免强侧光、长阴影、悬浮、硬边、灰底和镜面倒影。';

export const whiteProductReview='白底商品精修须逐项对照原照片。核对可见轮廓比例、左右朝向、把手连接、颜色材质、领型、袖型、扣数、口袋、刺绣及标识。忽略已移除的手和衣架、透视校正、柔光与轻熨造成的合理差异。不猜测模糊标签。确认有自然接触阴影和同向柔和投影，服装沿实际接触边缘投影。明显悬浮、缺少投影、投影过重或延伸至画面边缘未淡出时标记构图 low，不能为补影牺牲商品一致性。';

export function whiteProductPlan(photo){
 if(photo?.kind!=='image'||!photo.id)throw Error('请选择一张商品照片');
 return {
  mode:'generate',designMode:'original',version:1,createdAt:new Date().toISOString(),
  deliverySpec:{aspectRatio:'1:1'},items:[{
   whiteProduct:true,id:randomUUID(),order:1,status:'pending',purpose:'商品白底图',aspectRatio:'1:1',
   referenceIds:[photo.id],referenceUses:[{id:photo.id,use:'唯一商品实物依据'}],
   dependsOn:[],targetAssetId:null,assetId:null,error:null,
   sellingPoint:'',copyDirection:'无设计文字，text_mode=none。保留实物本身已有的商标和印刷内容，不新增文字。',
   designIntent:'将照片中的主商品精修成一张纯白底电商摄影图。只展示原商品，数量不变。',
   visualDirection:[
    '先观察商品，只选取与该实物匹配的精修要求写进生图指令。去手、人物、衣架和杂物，小范围遮挡依据相邻轮廓补全；轻校正倾斜，保留原有观察角度和左右朝向，禁止改款。纯白 #FFFFFF 无缝棚拍。默认大面积顶柔光略偏左，右侧充足补光，右后方形成可见的短柔影；保留自然明暗层次。',
    '立放物体采用接近正上方的均匀漫射柔光，背景无边界，严禁出现摄影器材、台面接缝和墙角，商品长边占画幅约85%，阴影收在底座附近。底部接触面有窄而清晰的暗部，外圈仅一小片浅灰柔影略偏右后，远小于底座，四边完整纯白留空。陶瓷保留釉面弧形高光和内壁阴影，透明件保留透光折射，金属控制过曝，包装保留印刷。',
    '服装按原版型自然平铺，轻熨运输造成的杂乱折痕，保留面料织纹、垂坠、设计褶皱与原有新旧特征。针织保留绒感、罗纹、袖口收褶和蓬松厚度；衬衫理顺领口、门襟和下摆，严格保留扣数、口袋、刺绣和领标。袖口、侧边、下摆右下方有近距离柔和投影，领口、褶内有层次，不加底座影。'
   ].join(''),
   newComposition:'正方形内商品完整居中，长边约占画面 85%，四周留白。',newScene:'纯白无缝背景',newCamera:'保留原图可见面的自然视角'
  }]
 };
}
