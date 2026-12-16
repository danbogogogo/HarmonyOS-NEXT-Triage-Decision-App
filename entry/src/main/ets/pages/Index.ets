@Entry
@Component
struct Index {
  @State title: string = '分级决策提醒助手';
  @State stage: string = 'P0 数据契约与工程基线';

  build() {
    Column({ space: 12 }) {
      Text(this.title)
        .fontSize(28)
        .fontWeight(FontWeight.Bold)
      Text(this.stage)
        .fontSize(16)
      Text('数据模型、样例批次与契约校验已就绪')
        .fontSize(14)
        .fontColor('#666666')
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .padding($r('app.float.page_padding'))
  }
}
