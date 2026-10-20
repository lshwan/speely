/** oxlint plugin for "No global mutable state" in .claude/rules/coding-style.md: one finding per module-level `let`. */

function moduleLetDeclarators(statement) {
  const declaration =
    statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
  if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'let') return [];
  return declaration.declarations;
}

const noModuleLet = {
  create(context) {
    return {
      Program(program) {
        for (const statement of program.body) {
          for (const declarator of moduleLetDeclarators(statement)) {
            context.report({
              node: declarator,
              message: 'Keep state in an explicit object, not a module-level let.',
            });
          }
        }
      },
    };
  },
};

export default {
  meta: { name: 'module-state' },
  rules: { 'no-module-let': noModuleLet },
};
