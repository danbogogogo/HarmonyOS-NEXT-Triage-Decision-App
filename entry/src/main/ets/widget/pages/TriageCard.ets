let storage = new LocalStorage();

@Entry(storage)
@Component
struct TriageCard {
  @LocalStorageProp('pendingCount') pendingCount: string = '0';
  @LocalStorageProp('latestTitle') latestTitle: string = '暂无待决策';
  @LocalStorageProp('latestSummary') latestSummary: string = '打开应用加载样例';

  build() {
    FormLink({
      action: 'router',
      abilityName: 'EntryAbility',
      params: {
        targetTab: 1
      }
    }) {
      Column({ space: 8 }) {
        Row() {
          Column({ space: 2 }) {
            Text('分级决策提醒')
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor('#667085')
            Text('待拍板事项')
              .fontSize(18)
              .fontWeight(FontWeight.Bold)
              .fontColor('#101828')
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1)
          Text(this.pendingCount)
            .fontSize(34)
            .fontWeight(FontWeight.Bold)
            .fontColor('#B42318')
        }
        .width('100%')

        Text(this.latestTitle)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor('#101828')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')

        Text(this.latestSummary)
          .fontSize(12)
          .fontColor('#667085')
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')

        Text('点击进入待决策中心')
          .fontSize(11)
          .fontColor('#175CD3')
          .width('100%')
      }
      .width('100%')
      .height('100%')
      .padding(16)
      .backgroundColor('#FFFFFF')
      .borderRadius(16)
      .border({ width: 1, color: '#E4E7EC' })
    }
  }
}
