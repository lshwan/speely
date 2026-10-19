/** oxlint plugin for the Layout rule in .claude/rules/coding-style.md: statements and declarations each get their own line. */

function reportSharedLines(context, nodes, message) {
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i].loc.start.line === nodes[i - 1].loc.end.line) {
      context.report({ node: nodes[i], message });
    }
  }
}

const oneStatementPerLine = {
  create(context) {
    const message = 'Put each statement on its own line.';
    const checkBody = node => reportSharedLines(context, node.body, message);
    return {
      Program: checkBody,
      BlockStatement: checkBody,
      StaticBlock: checkBody,
      SwitchCase: node => reportSharedLines(context, node.consequent, message),
    };
  },
};

const oneDeclarationPerLine = {
  create(context) {
    return {
      VariableDeclaration(node) {
        // A for-loop header declares its counters together by design.
        if (node.parent.type === 'ForStatement' && node.parent.init === node) return;
        reportSharedLines(context, node.declarations, 'Declare one variable per line.');
      },
    };
  },
};

export default {
  meta: { name: 'layout' },
  rules: {
    'one-statement-per-line': oneStatementPerLine,
    'one-declaration-per-line': oneDeclarationPerLine,
  },
};
