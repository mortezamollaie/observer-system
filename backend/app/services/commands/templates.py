"""Parsing and safe shell substitution for manually supplied command variables."""

import re
import shlex

# A backslash before the braces (\{{) keeps them literal; it is dropped when the command runs.
ESCAPED_BRACES = "\\{{"
_VARIABLE = re.compile(r"(?<!\\)\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}")
# Brace pairs holding only a name-like word, which look like a mistyped variable.
_MALFORMED_VARIABLE = re.compile(r"\{\{\s*[A-Za-z0-9_-]*\s*\}\}")
_UNCLOSED_BRACES = re.compile(r"\{\{(?!.*?\}\})", re.DOTALL)


MAX_COMMAND_VARIABLES = 100


MAX_COMMAND_VARIABLE_VALUE_LENGTH = 4096


def command_variable_names(command_text: str) -> list[str]:
    """Return distinct template names in first-use order.

    Other brace pairs, such as Docker's {{.Names}}, stay literal. Pairs that hold
    only a name-like word, or are never closed, are rejected so a mistyped
    variable is not saved as a command that never prompts. Write \\{{ to keep a
    name such as {{end}} literal.
    """
    names = list(dict.fromkeys(match.group(1) for match in _VARIABLE.finditer(command_text)))
    remaining = _VARIABLE.sub("", command_text.replace(ESCAPED_BRACES, ""))
    if _MALFORMED_VARIABLE.search(remaining) or _UNCLOSED_BRACES.search(remaining):
        raise ValueError(
            "Use command variables in the form {{name}} with letters, numbers, and underscores, "
            "or write \\{{ for literal braces"
        )
    if len(names) > MAX_COMMAND_VARIABLES:
        raise ValueError(f"A command project can use at most {MAX_COMMAND_VARIABLES} distinct variables")
    return names


def project_variable_names(command_texts: list[str]) -> list[str]:
    """Return distinct variable names across an ordered set of commands."""
    names: list[str] = []
    seen: set[str] = set()
    for command_text in command_texts:
        for name in command_variable_names(command_text):
            if name not in seen:
                names.append(name)
                seen.add(name)
                if len(names) > MAX_COMMAND_VARIABLES:
                    raise ValueError(f"A command project can use at most {MAX_COMMAND_VARIABLES} distinct variables")
    return names


def validate_command_variables(command_texts: list[str], values: dict[str, str]) -> list[str]:
    """Check that supplied values exactly match the selected commands' variables."""
    required = project_variable_names(command_texts)
    supplied = set(values)
    missing = [name for name in required if name not in supplied]
    extra = sorted(supplied.difference(required))
    if missing:
        raise ValueError(f"Enter a value for every command variable: {', '.join(missing)}")
    if extra:
        raise ValueError(f"Unknown command variable(s): {', '.join(extra)}")
    for name, value in values.items():
        if not isinstance(value, str):
            raise ValueError(f"The value for {name} must be text")
        if len(value) > MAX_COMMAND_VARIABLE_VALUE_LENGTH:
            raise ValueError(f"The value for {name} must be {MAX_COMMAND_VARIABLE_VALUE_LENGTH} characters or fewer")
        if "\x00" in value:
            raise ValueError(f"The value for {name} cannot contain a null byte")
    return required


VARIABLE_SHELL_PREFIX = "OBSERVER_VAR_"


_COMMENT_BOUNDARY = set(" \t\n;&|()<>")


def command_variable_assignments(command_text: str, values: dict[str, str]) -> str:
    """Return shell assignments for the variables a command uses.

    Values are quoted once, at the start of the script, where the shell context is
    always known. The command itself only references the resulting shell
    variables, and the shell never re-parses an expansion as syntax.
    """
    required = command_variable_names(command_text)
    validate_command_variables([command_text], {name: values[name] for name in required if name in values})
    assignments: list[str] = []
    for name in required:
        if name not in values:
            raise ValueError(f"Enter a value for command variable: {name}")
        assignments.append(f"{VARIABLE_SHELL_PREFIX}{name}={shlex.quote(values[name])}; ")
    return "".join(assignments)


def render_command_template(command_text: str, values: dict[str, str]) -> str:
    """Replace each {{name}} with a reference to its shell variable.

    Run the result after command_variable_assignments(). The reference matches the
    surrounding quoting so an unquoted or quoted value stays one word: unquoted
    and double-quoted contexts expand the variable, and single-quoted text is
    closed, joined with the expansion and reopened. Comments and command
    substitutions are tracked so quotes inside them do not shift the context.
    If the context is still misjudged, the value can be split or shown literally,
    but it is never executed.
    """
    required = command_variable_names(command_text)
    missing = [name for name in required if name not in values]
    if missing:
        raise ValueError(f"Enter a value for command variable: {missing[0]}")

    output: list[str] = []
    # One frame per command substitution level: [quote character or None, open parentheses].
    frames: list[list] = [[None, 0]]
    index = 0
    length = len(command_text)
    while index < length:
        frame = frames[-1]
        quote = frame[0]
        if command_text.startswith(ESCAPED_BRACES, index):
            output.append("{{")
            index += len(ESCAPED_BRACES)
            continue
        match = _VARIABLE.match(command_text, index)
        if match:
            reference = "${" + VARIABLE_SHELL_PREFIX + match.group(1) + "}"
            if quote == "'":
                output.append(f"'\"{reference}\"'")
            elif quote == '"':
                output.append(reference)
            else:
                output.append(f'"{reference}"')
            index = match.end()
            continue

        character = command_text[index]
        following = command_text[index + 1] if index + 1 < length else ""
        if quote == "'":
            output.append(character)
            if character == "'":
                frame[0] = None
        elif character == "\\" and following:
            output.append(character + following)
            index += 1
        elif character == "$" and following == "(":
            output.append("$(")
            frames.append([None, 0])
            index += 1
        elif quote == '"':
            output.append(character)
            if character == '"':
                frame[0] = None
        elif character in {"'", '"'}:
            output.append(character)
            frame[0] = character
        elif character == "#" and (index == 0 or command_text[index - 1] in _COMMENT_BOUNDARY):
            end = command_text.find("\n", index)
            end = length if end == -1 else end
            output.append(command_text[index:end])
            index = end
            continue
        elif character == "(":
            output.append(character)
            frame[1] += 1
        elif character == ")":
            output.append(character)
            if frame[1]:
                frame[1] -= 1
            elif len(frames) > 1:
                frames.pop()
        else:
            output.append(character)
        index += 1

    return "".join(output)
