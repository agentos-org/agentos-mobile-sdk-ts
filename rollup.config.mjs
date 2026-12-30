// Compile the two runtimes independently. The tool bundle runs without a DOM.
function entry(name) {
  const output = [
    { file: 'dist/' + name + '.js', format: 'es' },
    { file: 'dist/' + name + '.cjs', format: 'cjs', exports: 'named' }
  ];
  if (name === 'index') {
    output.push({ file: 'dist/index.umd.js', format: 'umd', name: 'AgentOSMobile', exports: 'named' });
  }
  return { input: '.build/' + name + '.js', output };
}

export default [entry('index'), entry('quickjs')];
