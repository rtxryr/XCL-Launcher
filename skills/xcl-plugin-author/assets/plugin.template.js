/* XCL 插件模板：最小命令插件。单文件，只用全局对象 xcl。 */
xcl.commands.register({
  id: 'hello',
  title: '打个招呼',
  desc: '弹一句问候',
  run() {
    xcl.ui.toast('插件跑起来了', 'ok');
  }
});
