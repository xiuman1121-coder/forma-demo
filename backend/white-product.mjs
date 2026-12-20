import {randomUUID} from 'node:crypto';

export function whiteProductPlan(photo){
 if(photo?.kind!=='image'||!photo.id)throw Error('请选择一张商品照片');
 return {
  mode:'generate',designMode:'original',version:1,createdAt:new Date().toISOString(),
  deliverySpec:{aspectRatio:'1:1'},items:[{
   id:randomUUID(),order:1,status:'pending',purpose:'商品白底图',aspectRatio:'1:1',
   referenceIds:[photo.id],referenceUses:[{id:photo.id,use:'唯一商品实物依据'}],
   dependsOn:[],targetAssetId:null,assetId:null,error:null,
   sellingPoint:'',copyDirection:'无设计文字，text_mode=none。保留实物本身已有的商标和印刷内容，不新增文字。',
   designIntent:'将照片中的主商品精修成一张纯白底电商摄影图。只展示原商品，数量不变。',
   visualDirection:'移除手指、人物、杂物及环境背景，依据可见轮廓自然补全小范围遮挡，不推测不可见的品牌或型号。保留真实颜色、材质、透明质感、结构和配件。校正倾斜与透视，不拉伸。柔光棚拍，保留极淡接触阴影，四周纯白 #FFFFFF，无边框、装饰、特写或水印。',
   newComposition:'正方形内商品完整居中，长边约占画面 85%，四周留白。',newScene:'纯白无缝背景',newCamera:'保留原图可见面的自然视角'
  }]
 };
}
