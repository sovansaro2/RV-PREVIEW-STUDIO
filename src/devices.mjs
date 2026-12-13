// Representative CSS viewport presets, not physical display resolutions.
export const presets = {
 Mobile: [['iPhone 15',393,852],['Compact iPhone',375,667],['Large iPhone',430,932],['Android compact',360,800],['Android large',412,915]],
 Tablet: [['iPad',820,1180],['iPad mini',744,1133],['Large tablet',1024,1366],['Android tablet',800,1280]],
 Desktop: [['Desktop',1920,1080],['Laptop',1366,768],['HD+',1600,900],['QHD',2560,1440]]
};
export function viewport(mode,index,landscape=false){
 const options=presets[mode==='Split'?'Mobile':mode];
 if(!options) throw new Error('Unknown device mode');
 const [,w,h]=options[index]??options[0];
 return landscape?[h,w]:[w,h];
}
export function fitScale(availableWidth,availableHeight,w,h,zoom=1){
 if (![availableWidth,availableHeight,w,h,zoom].every(Number.isFinite)||w<=0||h<=0||zoom<=0) return 0;
 return Math.max(0,Math.min((availableWidth-24)/w,(availableHeight-24)/h,1))*Math.min(zoom,1);
}
