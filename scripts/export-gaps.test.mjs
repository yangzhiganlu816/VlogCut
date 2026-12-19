import test from 'node:test';
import assert from 'node:assert/strict';
import {exportGaps} from '../apps/studio/src/export-gaps.ts';
const clip=(at,duration,type='video',extra={})=>({at,duration,type,src:'assets/a',...extra});
const track=(...clips)=>({kind:'video',clips});
const example=track(clip(1,2),clip(5,2));
for(const [name,tracks,range,expected] of [
 ['首中尾',[example],null,[[0,1],[3,5],[7,9]]],['仅中段',[example],[2,6],[[3,5]]],['只选空白',[example],[3,4],[[3,4]]],['裁到项目末尾',[example],[6,20],[[7,9]]],['无空隙',[example],[1,3],[]],['纯音频',[track(clip(0,9,'audio'))],null,[[0,9]]],['禁用和隐藏',[{...track(clip(0,9)),hidden:true},track(clip(0,9,'video',{disabled:true}))],null,[[0,9]]],['叠加画面补齐',[example,{kind:'overlay',clips:[clip(0,1,'image'),clip(3,2,'scene'),clip(7,2)]}],null,[]],['仅一帧缺口',[track(clip(0,9-1/30))],null,[[9-1/30,9]]],['无轨道',[],null,[[0,9]]]
])test(name,()=>assert.deepEqual(exportGaps(tracks,9,range?{inPoint:range[0],outPoint:range[1]}:undefined,30),expected));

