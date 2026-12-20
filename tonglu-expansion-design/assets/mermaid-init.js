(function () {
  if (typeof mermaid === 'undefined') return;

  mermaid.initialize({
    startOnLoad: true,
    theme: 'base',
    securityLevel: 'loose',
    fontFamily: "'WorkSans', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    themeVariables: {
      background: '#fffef9',
      primaryColor: '#fffef9',
      primaryTextColor: '#173b32',
      primaryBorderColor: '#cbd1c5',
      lineColor: '#748078',
      secondaryColor: '#f5f5ef',
      tertiaryColor: '#f5f5ef',
      fontSize: '13px',
      edgeLabelBackground: '#f5f5ef'
    },
    flowchart: {
      curve: 'basis',
      padding: 16,
      nodeSpacing: 34,
      rankSpacing: 46,
      htmlLabels: true
    },
    stateDiagram: {
      padding: 12
    }
  });
})();
