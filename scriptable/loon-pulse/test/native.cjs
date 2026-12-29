// 仅用于离线测试，保留 WidgetStack 布局树和 DrawContext 中的折线。
class Stack {
  constructor(axis="row") { this.axis=axis; this.children=[]; }
  layoutHorizontally() { this.axis="row"; }
  layoutVertically() { this.axis="column"; }
  centerAlignContent() { this.center=true; }
  setPadding(...values) { this.padding=values; }
  add(child) { this.children.push(child);return child; }
  addText(value) { return this.add({value}); }
  addStack() { return this.add(new Stack()); }
  addSpacer(value) { this.add({gap:value ?? null}); }
}
class ListWidget extends Stack { constructor(){super("column");} }
class DrawContext {
  constructor(){ this.segments=[]; }
  setStrokeColor(color){ this.color=color; }
  setLineWidth(width){ this.width=width; }
  addPath(path){ this.path=path; }
  strokePath(){ this.segments.push({points:this.path.points,color:this.color,width:this.width}); }
  getImage(){ return {segments:this.segments,size:this.size}; }
}
function environment(width=390) {
  return {
    FileManager:{local:()=>({libraryDirectory:()=>"",joinPath:()=>"cache",writeString(){}})},
    Keychain:{contains:()=>false},config:{},ListWidget,DrawContext,
    Device:{screenSize:()=>({width})},URLScheme:{forRunningScript:()=>"scriptable://test"},
    Font:{boldSystemFont:size=>({size,weight:700}),semiboldSystemFont:size=>({size,weight:600})},
    Color:class {constructor(hex){this.hex=hex;}},
    LinearGradient:class {},
    Point:class {constructor(x,y){this.x=x;this.y=y;}},
    Size:class {constructor(width,height){this.width=width;this.height=height;}},
    Path:class {addLines(points){this.points=points;}}
  };
}
module.exports=environment;
