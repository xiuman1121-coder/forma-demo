import {execFileSync} from 'node:child_process';
export function squareFixture(source,target){
 if(process.platform==='darwin')execFileSync('sips',['-s','format','png','-z','64','64',source,'--out',target],{stdio:'ignore'});
 else execFileSync('python3',['-c','from PIL import Image; import sys; Image.open(sys.argv[1]).resize((64,64)).save(sys.argv[2])',source,target]);
}
