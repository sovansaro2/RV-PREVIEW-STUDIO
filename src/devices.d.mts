export const presets: Record<'Mobile'|'Tablet'|'Desktop', readonly (readonly [string,number,number])[]>;
export function viewport(mode: keyof typeof presets|'Split',index:number,landscape?:boolean): [number,number];
export function fitScale(availableWidth:number,availableHeight:number,w:number,h:number,zoom?:number):number;
