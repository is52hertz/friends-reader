// Friends Reader — the word lists of whole-page mode (整页中文), loaded before content.js.
//
// A label standing alone ("Sign up", "Fork", "Public") gives an engine nothing to go by: Google
// made 报名, 叉 and 民众 of these three. The labels every site uses, and the ones a site uses in
// its own sense, are therefore not sent to an engine at all: they are looked up here, which is
// also instant and the same on every page.
//
// Keys are whole labels in lower case (content.js lowers the page's text, and carries a count in
// front and a colon or dots at the end over: `{n}` stands for the count). A value equal to its key
// pins a word that is to stay as it is. Only labels with one sense belong in `common`; a word
// that means something else on one site goes into that site's list, which is looked at first.
//
// The register is that of mature Chinese
// software, not chatty (无结果, 创建副本, 跳至主要内容). Words whose sense depends on the site are
// left to the engine when Google's own answer is no worse (report, events); kept where it is
// (apply 应用, not 申请; next 下一步, not 下一个; previous 上一步, not 以前的).

globalThis.DZ_LABELS = {
  common: {
    // Getting around
    'home': '首页', 'about': '关于', 'about us': '关于我们', 'contact': '联系我们', 'contact us': '联系我们',
    'help': '帮助', 'help center': '帮助中心', 'support': '支持', 'docs': '文档', 'documentation': '文档',
    'blog': '博客', 'news': '新闻', 'pricing': '价格', 'product': '产品', 'products': '产品', 'features': '功能',
    'solutions': '解决方案', 'resources': '资源', 'community': '社区', 'company': '公司', 'careers': '招聘',
    'team': '团队', 'partners': '合作伙伴', 'customers': '客户', 'enterprise': '企业版', 'developers': '开发者',
    'businesses': '企业', 'download': '下载', 'downloads': '下载', 'explore': '探索', 'discover': '发现',
    'learn': '学习', 'learn more': '了解更多', 'read more': '阅读更多', 'more': '更多', 'see all': '查看全部',
    'view all': '查看全部', 'show all': '显示全部', 'show more': '显示更多', 'show less': '收起',
    'load more': '加载更多', 'see more': '查看更多', 'get started': '开始使用', 'getting started': '入门',
    'quick start': '快速入门', 'tutorial': '教程', 'tutorials': '教程', 'guide': '指南', 'guides': '指南',
    'examples': '示例', 'reference': '参考', 'api reference': 'API 参考', 'changelog': '更新日志',
    'release notes': '发行说明', 'roadmap': '路线图', 'faq': '常见问题', 'forum': '论坛',
    'dashboard': '仪表盘', 'overview': '概览', 'menu': '菜单', 'navigation': '导航', 'skip to content': '跳至主要内容', 'skip to main content': '跳至主要内容', 'back to home': '返回首页',
    'back to top': '回到顶部', 'table of contents': '目录', 'on this page': '本页内容', 'contents': '目录',

    // Accounts
    'sign in': '登录', 'log in': '登录', 'login': '登录', 'sign up': '注册', 'register': '注册',
    'sign out': '退出登录', 'log out': '退出登录', 'logout': '退出登录', 'create account': '创建账号',
    'create an account': '创建账号', 'forgot password?': '忘记密码？', 'forgot password': '忘记密码',
    'forgot your password?': '忘记密码？', 'reset password': '重置密码', 'password': '密码', 'username': '用户名',
    'email': '邮箱', 'email address': '邮箱地址', 'remember me': '记住我', 'account': '账号',
    'my account': '我的账号', 'profile': '个人资料', 'settings': '设置', 'preferences': '偏好设置',
    'notifications': '通知', 'messages': '消息', 'inbox': '收件箱', 'billing': '账单', 'subscription': '订阅',
    'sign up for free': '免费注册', 'try for free': '免费试用', 'start free trial': '开始免费试用',
    'continue with google': '使用 Google 账号继续', 'continue with github': '使用 GitHub 账号继续',
    'continue with apple': '使用 Apple 账号继续', 'or': '或',
    'change password': '修改密码', 'confirm password': '确认密码', 'verification code': '验证码',
    'two-factor authentication': '双重认证', 'switch account': '切换账号', 'delete account': '删除账号',
    'payment method': '支付方式', 'free trial': '免费试用', 'workspace': '工作区', 'members': '成员',
    'permissions': '权限', 'owner': '所有者', 'integrations': '集成', 'appearance': '外观',
    'dark mode': '深色模式', 'light mode': '浅色模式',

    // Things to do
    'search': '搜索', 'submit': '提交', 'cancel': '取消', 'save': '保存', 'save changes': '保存更改',
    'delete': '删除', 'remove': '移除', 'edit': '编辑', 'update': '更新', 'add': '添加', 'create': '创建',
    'close': '关闭', 'open': '打开', 'back': '返回', 'next': '下一步', 'previous': '上一步', 'continue': '继续',
    'confirm': '确认', 'ok': '确定', 'yes': '是', 'no': '否', 'apply': '应用', 'reset': '重置', 'clear': '清除',
    'clear all': '全部清除', 'copy': '复制', 'copied': '已复制', 'copied!': '已复制！', 'copy link': '复制链接',
    'paste': '粘贴', 'share': '分享', 'send': '发送', 'reply': '回复', 'comment': '评论', 'comments': '评论',
    'publish': '发布', 'upload': '上传', 'import': '导入', 'export': '导出', 'print': '打印', 'refresh': '刷新',
    'reload': '重新加载', 'retry': '重试', 'try again': '重试', 'undo': '撤销', 'redo': '重做', 'select': '选择',
    'select all': '全选', 'filter': '筛选', 'filters': '筛选', 'sort': '排序', 'sort by': '排序方式',
    'view': '查看', 'preview': '预览', 'details': '详情', 'view details': '查看详情', 'hide': '隐藏',
    'expand': '展开', 'collapse': '折叠', 'expand all': '全部展开', 'collapse all': '全部折叠', 'options': '选项',
    'more options': '更多选项', 'follow': '关注', 'following': '正在关注', 'followers': '关注者',
    'unfollow': '取消关注', 'subscribe': '订阅', 'unsubscribe': '取消订阅', 'feedback': '反馈',
    'send feedback': '发送反馈', 'install': '安装', 'uninstall': '卸载', 'enable': '启用', 'disable': '禁用',
    'connect': '连接', 'disconnect': '断开连接', 'rename': '重命名', 'duplicate': '创建副本', 'move': '移动',
    'archive': '归档', 'restore': '恢复', 'invite': '邀请', 'join': '加入', 'leave': '退出', 'accept': '接受',
    'decline': '拒绝', 'dismiss': '忽略', 'skip': '跳过', 'done': '完成', 'finish': '完成', 'got it': '知道了',
    'buy now': '立即购买', 'add to cart': '加入购物车', 'cart': '购物车', 'checkout': '结账', 'orders': '订单',
    'upgrade': '升级', 'contact sales': '联系销售', 'custom': '自定义', 'customize': '自定义',
    'get a demo': '预约演示', 'request a demo': '预约演示', 'book a demo': '预约演示',
    'open in new tab': '在新标签页中打开', 'fullscreen': '全屏', 'discard changes': '放弃更改', 'reset to default': '恢复默认',

    // Prices
    '/mo': '/月', '/mo.': '/月', '/month': '/月', '/ month': '/月', 'per month': '每月', '/yr': '/年',
    '/year': '/年', '/ year': '/年', 'per year': '每年', '/user': '/用户', 'monthly': '按月', 'yearly': '按年',
    'annually': '按年', 'billed monthly': '按月付费', 'billed annually': '按年付费', 'most popular': '最受欢迎',

    // States
    'loading': '加载中', 'saving': '保存中', 'saved': '已保存', 'success': '成功', 'error': '错误',
    'warning': '警告', 'failed': '失败', 'required': '必填', 'optional': '可选', 'enabled': '已启用',
    'disabled': '已禁用', 'online': '在线', 'offline': '离线', 'public': '公开', 'private': '私有',
    'draft': '草稿', 'pending': '待处理', 'completed': '已完成', 'closed': '已关闭', 'new': '新建',
    'unsaved changes': '未保存的更改', 'processing': '处理中', 'coming soon': '即将推出', 'read-only': '只读',
    'no results': '无结果', 'no results found': '未找到结果', 'not found': '未找到', 'page not found': '页面未找到',

    // Columns and fields
    'name': '名称', 'title': '标题', 'description': '描述', 'date': '日期', 'time': '时间', 'type': '类型',
    'status': '状态', 'size': '大小', 'price': '价格', 'total': '总计', 'tags': '标签', 'category': '分类',
    'categories': '分类', 'author': '作者', 'language': '语言', 'languages': '语言', 'version': '版本',
    'license': '许可证', 'created': '创建时间', 'updated': '更新时间', 'last updated': '最近更新',

    // The foot of the page
    'privacy': '隐私', 'privacy policy': '隐私政策', 'terms': '条款', 'terms of service': '服务条款',
    'terms of use': '使用条款', 'terms and conditions': '条款与条件', 'cookie policy': 'Cookie 政策',
    'cookies': 'Cookie', 'cookie settings': 'Cookie 设置', 'manage cookies': '管理 Cookie', 'legal': '法律信息',
    'security': '安全', 'sitemap': '网站地图', 'accessibility': '无障碍', 'all rights reserved': '保留所有权利',
    'do not share my personal information': '请勿共享我的个人信息',

    // Sorting and time
    'all': '全部', 'none': '无', 'other': '其他', 'others': '其他', 'popular': '热门', 'trending': '趋势',
    'latest': '最新', 'recent': '最近', 'featured': '精选', 'recommended': '推荐', 'newest': '最新',
    'ascending': '升序', 'descending': '降序', 'last 24 hours': '最近 24 小时', 'last 7 days': '最近 7 天',
    'last 30 days': '最近 30 天', 'last 90 days': '最近 90 天', 'oldest': '最早', 'free': '免费', 'today': '今天', 'yesterday': '昨天', 'tomorrow': '明天', 'just now': '刚刚',
  },

  sites: {
    // GitHub: its own vocabulary, in the words of its Chinese documentation.
    'github.com': {
      'code': '代码', 'issues': '议题', 'pull requests': '拉取请求', 'actions': 'Actions', 'projects': '项目',
      'wiki': 'Wiki', 'security': '安全', 'insights': '洞察', 'discussions': '讨论', 'models': '模型',
      'security and quality': '安全与质量', 'fork': '复刻', 'forks': '复刻', 'star': '星标', 'stars': '星标',
      'starred': '已加星标', 'unstar': '取消星标', 'watch': '关注', 'unwatch': '取消关注', 'sponsor': '赞助',
      'sponsors': '赞助者', 'watching': '人关注', 'watchers': '关注者', 'branches': '分支', 'branch': '分支', 'tags': '标签', 'commits': '提交',
      'releases': '发行版', 'packages': '软件包', 'contributors': '贡献者', 'readme': 'README',
      'code of conduct': '行为准则', 'contributing': '贡献指南', 'mit license': 'MIT 许可证',
      'security policy': '安全策略', 'activity': '动态', 'custom properties': '自定义属性',
      'go to file': '转到文件', 'add file': '添加文件', 'used by': '被依赖', 'report repository': '举报仓库',
      'repositories': '仓库', 'repository': '仓库', 'open': '未关闭', 'closed': '已关闭', 'merged': '已合并',
      'new issue': '新建议题', 'new pull request': '新建拉取请求', 'labels': '标签', 'milestones': '里程碑',
      'assignees': '负责人', 'reviewers': '审查者', 'participants': '参与者', 'files changed': '更改的文件',
      'conversation': '对话', 'checks': '检查', 'compare': '比较', 'blame': '追溯', 'raw': '原始内容',
      'history': '历史记录', 'pinned': '已置顶', 'organizations': '组织', 'achievements': '成就',
      'marketplace': '市场', 'trending': '趋势', 'collections': '合集', 'topics': '主题', 'local': '本地',
      'clone': '克隆', 'download zip': '下载 ZIP', 'latest': '最新', 'verified': '已验证',
      'suggested workflows': '推荐的工作流', 'footer navigation': '页脚导航', 'platform': '平台',
      '{n} commits': '{n} 次提交', '{n} commit': '{n} 次提交', '{n} branches': '{n} 个分支',
      '{n} branch': '{n} 个分支', '{n} tags': '{n} 个标签', '{n} tag': '{n} 个标签', '{n} stars': '{n} 星标',
      '{n} forks': '{n} 复刻', '{n} watching': '{n} 人关注', '{n} contributors': '{n} 位贡献者',
      '{n} open': '{n} 个未关闭', '{n} closed': '{n} 个已关闭',
    },
    // Hacker News: one lower-case word a link, each in the site's own sense.
    'news.ycombinator.com': {
      'new': '最新', 'past': '往期', 'comments': '评论', 'ask': '问答', 'show': '展示', 'jobs': '招聘',
      'submit': '提交', 'login': '登录', 'hide': '隐藏', 'flag': '举报', 'favorite': '收藏', 'parent': '上级',
      'root': '根评论', 'prev': '上一条', 'next': '下一条', 'discuss': '讨论', 'guidelines': '准则',
      'lists': '榜单', 'api': 'API', 'welcome': '欢迎', 'threads': '我的评论', '{n} comments': '{n} 条评论',
      '{n} comment': '{n} 条评论', '{n} points': '{n} 分', '{n} point': '{n} 分', 'more': '更多',
      'apply to yc': '申请 YC',
    },
  },
};
