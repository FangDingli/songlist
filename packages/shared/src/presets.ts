export interface PresetGenreGroup {
  label: string
  items: readonly string[]
}

/** 常用语种预设列表（参考星落歌单语种分类） */
export const PRESET_LANGUAGES: readonly string[] = [
  '国语',
  '粤语',
  '英语',
  '日语',
  '韩语',
  '法语',
  '德语',
  '西班牙语',
  '葡萄牙语',
  '意大利语',
  '闽南语',
  '吴语',
  '潮语',
  '泰语',
  '纯音乐',
  '其他'
]

/** 树形歌曲曲风 / 分类预设（按用途分组，供歌曲编辑页「更多」弹窗选择） */
export const PRESET_GENRE_GROUPS: readonly PresetGenreGroup[] = [
  {
    label: '常用分类',
    items: [
      '流行',
      '古风',
      '国风',
      'ACG',
      'V家',
      '东方',
      '经典',
      '怀旧',
      '民谣',
      '民族',
      '美声',
      '爵士',
      '摇滚',
      '电子',
      '金属',
      '戏腔',
      '性感',
      'RAP',
      'JPOP',
      '儿歌',
      '整活',
      '可爱',
      '治愈',
      '温柔',
      '活泼',
      '悲伤',
      '空灵',
      '童年回忆',
      'OST',
      '动漫',
      '影视金曲',
      '游戏',
      '原创曲',
      '弹唱',
      '合唱',
      '舞曲',
      '偶像',
      '音乐剧',
      '哥特',
      '特摄',
      '说唱',
      '喊麦',
      '配音',
      '方言',
      '约德尔',
      '其他'
    ]
  },
  {
    label: '声音分类',
    items: ['安静', '适中', '较吵']
  },
  {
    label: '音高分类',
    items: ['高音', '中音', '低音']
  },
  {
    label: '小众分类',
    items: ['小甜歌', '苦情歌', '推荐', '招牌', '小众']
  },
  {
    label: 'QQ音乐分类',
    items: [
      'Pop',
      'Classical',
      'Other',
      'Children',
      'Dance',
      'Easy Listening',
      'Electronica',
      'Folk',
      'R&B',
      'Rap/Hip Hop',
      'Reggae',
      'Rock',
      'Soundtrack',
      'World Music',
      'Alternative',
      'Animation',
      'Country'
    ]
  }
]

/** 新歌单无历史数据时用于兜底的默认高频曲风 */
export const DEFAULT_QUICK_GENRES: readonly string[] = [
  '流行',
  '古风',
  '国风',
  'ACG',
  '怀旧',
  '民谣',
  '摇滚',
  '治愈',
  '弹唱',
  '动漫'
]
