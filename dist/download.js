import {zipFiles} from './zip.js';

function original(version) {
  const url = new URL(version.image, location.origin);
  const ext = url.pathname.match(/^\/media\/[a-f0-9-]+\.(png|jpg|webp)$/i)?.[1];
  if (!ext || url.origin !== location.origin) throw Error('作品地址无效，请刷新后重试');
  return {url:url.pathname, ext};
}

function save(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
}

async function render(blob, layer) {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image,0,0);
    const size = layer.size * canvas.width / 1080;
    ctx.fillStyle = layer.color;
    ctx.font = `600 ${size}px "PingFang SC",sans-serif`;
    ctx.textBaseline = 'top';
    let y = layer.y * canvas.height / 100;
    const lineOut = line => { ctx.fillText(line, layer.x * canvas.width / 100, y); y += size * 1.25 };
    for (const paragraph of layer.text.split('\n')) {
      let line = '';
      for (const char of paragraph) {
        if (line && ctx.measureText(line + char).width > canvas.width * .9) {
          lineOut(line);
          line = '';
        }
        line += char;
      }
      lineOut(line);
    }
    return await new Promise((resolve,reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('合成失败，请重试')), 'image/png'));
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

async function readImage(url, layer) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('下载超时，请检查网络后重试'));
      controller.abort();
    }, 60000);
  });
  async function load() {
    const response = await fetch(url, {signal:controller.signal});
    if (response.status === 401 || response.redirected) throw Error('请重新登录后下载');
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error('原图读取失败，请刷新后重试');
    const blob = await response.blob();
    if (!blob.size) throw Error('原图为空，请重试');
    return layer?.text ? render(blob,layer) : blob;
  }
  try { return await Promise.race([load(),timeout]) }
  finally { clearTimeout(timer) }
}

export async function downloadAssets(assets, progress) {
  const files = [];
  let total = 0;
  for (const [index, asset] of assets.entries()) {
    const version = asset.versions.at(-1);
    const {url, ext} = original(version);
    const title = (asset.title || '作品').replace(/[\\/:*?"<>|]/g,'_').slice(0,60);
    const name = title + '.' + (version.layer?.text ? 'png' : ext);
    if (assets.length === 1 && !version.layer?.text) return save(url,name);
    progress(assets.length === 1 ? '合成中…' : `读取 ${index+1}/${assets.length}`);
    const blob = await readImage(url,version.layer);
    if (assets.length === 1) return saveBlob(blob,name);
    total += blob.size;
    if (total > 512*1024*1024) throw Error('所选文件过大，请分批下载');
    files.push({name:String(index+1).padStart(2,'0')+'-'+name,data:new Uint8Array(await blob.arrayBuffer())});
  }
  progress('打包中…');
  await new Promise(resolve => setTimeout(resolve,30));
  saveBlob(zipFiles(files),`Forma-已选${files.length}张.zip`);
}

function saveBlob(blob,name) {
  const url = URL.createObjectURL(blob);
  try { save(url,name) }
  finally { setTimeout(() => URL.revokeObjectURL(url),60000) }
}
