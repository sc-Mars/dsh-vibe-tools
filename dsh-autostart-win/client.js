/**
 * Client half of the autostart bundle.
 *
 * Contributes one row to Settings → General that reads and writes the
 * Host-backed `mode` preference through the shared `ctx.configForms` service.
 * The Host half owns the actual Windows sign-in entry; this row only reports
 * and changes the preference.
 */
window.__ModuleLoader__.load({
  id: 'dsh-autostart-win',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Profile entry id of this bundle's Host row; also its settings namespace. */
    const ENTRY_ID = 'dsh-autostart-win';
    /** Locale namespace owning this row's copy. */
    const LOCALE_NS = 'dsh-autostart-win/settings';
    /** Row position inside the General section (after interface scale, before developer tools). */
    const ROW_ORDER = 14;

    /** Simplified Chinese dictionary (the key-set source of truth). */
    const zh = {
      'autostart.title': '开机自启',
      'autostart.description': '登录 Windows 后自动打开 DeepSeek Harness。写入当前用户的启动项，不需要管理员权限，随时可以在这里关掉。',
      'autostart.switchOn': '开启开机自启',
      'autostart.switchOff': '关闭开机自启',
      'autostart.error': '保存失败，请重试。',
    };

    /** English dictionary, checked complete against the Chinese key set. */
    const en = {
      'autostart.title': 'Start on sign-in',
      'autostart.description': 'Opens DeepSeek Harness automatically after you sign in to Windows. Writes the current user’s startup entry, needs no administrator rights, and can be turned off here at any time.',
      'autostart.switchOn': 'Turn on start on sign-in',
      'autostart.switchOff': 'Turn off start on sign-in',
      'autostart.error': 'Could not save. Try again.',
    };

    /** Row styles, following the host’s General rows and theme tokens. */
    const STYLES = [
      '.dabs_row{border-bottom:.5px solid var(--dsw-alias-border-l2);align-items:center;gap:8px;padding:16px 0;display:flex}',
      '.dabs_rowText{flex-direction:column;flex:1;gap:4px;min-width:0;padding-right:48px;display:flex}',
      '.dabs_title{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}',
      '.dabs_desc{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px}',
      '.dabs_error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}',
      '.dabs_switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3);cursor:pointer}',
      '.dabs_switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}',
      '.dabs_switch:disabled{cursor:default;opacity:.5}',
      '.dabs_switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
      '.dabs_thumb{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-switch-thumb);transition:transform .12s ease}',
      '.dabs_switch[aria-checked="true"] .dabs_thumb{background:var(--dsw-alias-label-primary-foreground);transform:translate(16px)}',
    ].join('');

    /**
     * Read the effective mode from the shared config form.
     * @param form - configForms controller for this entry.
     * @returns `logon` or `off`, or undefined while the document is unread.
     */
    function readMode(form) {
      const snapshot = form.getSnapshot();
      if (snapshot === undefined || snapshot === null) return undefined;
      if (snapshot.status === 'ready') {
        const value = snapshot.value;
        if (value === undefined || value === null || typeof value !== 'object') return 'off';
        return value.mode === 'logon' ? 'logon' : 'off';
      }
      if (snapshot.status === 'unavailable') return 'off';
      return undefined;
    }

    /**
     * Build the General-settings row for one config form.
     * @param form - configForms controller for this entry.
     * @param translate - row translator bound to this bundle's namespace.
     * @returns the row component.
     */
    function makeRow(form, translate) {
      return function AutostartRow() {
        const [mode, setMode] = React.useState(() => readMode(form));
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState(null);

        React.useEffect(() => {
          const sync = () => {
            setMode(readMode(form));
          };
          const unsubscribe = form.subscribe(sync);
          sync();
          return unsubscribe;
        }, []);

        const toggle = (next) => {
          setBusy(true);
          setError(null);
          Promise.resolve(form.set('mode', next ? 'logon' : 'off'))
            .catch(() => {
              setError('autostart.error');
            })
            .finally(() => {
              setBusy(false);
            });
        };

        const enabled = mode === 'logon';

        return h('div', { className: 'dabs_row' }, [
          h('div', { className: 'dabs_rowText', key: 'text' }, [
            h('div', { className: 'dabs_title', key: 'title' }, translate('autostart.title')),
            h('div', { className: 'dabs_desc', key: 'desc' }, translate('autostart.description')),
            error === null
              ? null
              : h('div', { className: 'dabs_error', key: 'error' }, translate(error)),
          ]),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': enabled,
            'aria-label': translate(enabled ? 'autostart.switchOff' : 'autostart.switchOn'),
            className: 'dabs_switch',
            disabled: busy || mode === undefined,
            onClick: () => toggle(!enabled),
          }, h('span', { className: 'dabs_thumb' })),
        ]);
      };
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.plugin = 'dsh-autostart-win';
          style.textContent = STYLES;
          document.head.appendChild(style);
          return () => {
            style.remove();
          };
        }, 'dsh-autostart-win: row styles');
        ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }), 'dsh-autostart-win: locale dictionaries');
        const form = ctx.configForms.get(ENTRY_ID);
        const translate = ctx.locale.bind(LOCALE_NS);
        ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item',
          id: 'dsh-autostart-win',
          order: ROW_ORDER,
          locale: LOCALE_NS,
        }, makeRow(form, translate)));
      },
    };
  },
});
