// SPDX-License-Identifier: GPL-3.0-only WITH STruCpp-runtime-exception
// Copyright (c) 2025 Autonomy®
// This file is part of the STruC++ Runtime Library and is covered by the
// STruC++ Runtime Library Exception. See COPYING.RUNTIME for details.
/**
 * STruC++ Runtime - Interactive PLC Test REPL
 *
 * Rich interactive REPL for testing compiled PLC programs.
 * Uses isocline for line editing, tab completion, history, and colored output.
 *
 * Features:
 *   - Tab completion for commands, program names, and variable names
 *   - Persistent command history with Ctrl+R search
 *   - Colored output with forced variable highlighting
 *   - Hex display for bit-string types (BYTE, WORD, DWORD, LWORD)
 *   - Cycle count in prompt
 */

#pragma once

#include "iec_types.hpp"
#include "iec_var.hpp"
#include "iec_enum.hpp"
#include "iec_force.hpp"
#include "iec_std_lib.hpp"
#include "isocline.h"
#include <string>
#include <type_traits>
#include <cmath>
#include <cstring>
#include <limits>
#include <exception>
#include <cstdlib>
#include <cstdio>
#include <cinttypes>
#include <vector>
#include <map>
#include <utility>
#include <algorithm>
#ifdef __unix__
#include <sys/ioctl.h>
#include <unistd.h>
#endif
#ifdef __APPLE__
#include <sys/ioctl.h>
#include <unistd.h>
#endif

namespace strucpp {

// =============================================================================
// Type Tags for REPL Value Display
// =============================================================================

enum class VarTypeTag {
    BOOL, SINT, INT, DINT, LINT,
    USINT, UINT, UDINT, ULINT,
    REAL, LREAL,
    BYTE, WORD, DWORD, LWORD,
    TIME, STRING, OTHER, LTIME
};

// =============================================================================
// Variable and Program Descriptors
// =============================================================================

/** An enumerator: its name and its value, sign-extended to 64 bits. */
struct EnumMember {
    const char* name;
    uint64_t value;
};

struct VarDescriptor {
    const char* name;
    VarTypeTag type;
    void* var_ptr;
    bool constant = false;  // A const object: `set` and `force` refuse it
    size_t length = 0;      // The declared length of a STRING
    const EnumMember* members = nullptr;  // The enumerators of an enumeration
    size_t member_count = 0;
    bool ranged = false;    // A subrange, from `low` to `high` (sign-extended)
    uint64_t low = 0;
    uint64_t high = 0;
};

/** The C++ enumeration a variable of an enumeration type holds. */
template <typename Var>
using enum_type_of = typename detail::iec_enum_of<typename std::remove_cv<Var>::type>::type;

/** n of a STRING(n) variable, for its descriptor. */
template <typename S>
constexpr size_t declared_length(const S&) { return detail::string_capacity<S>::value; }

struct ProgramDescriptor {
    const char* name;
    ProgramBase* instance;
    VarDescriptor* vars;
    size_t var_count;
    int64_t interval_ns;  // Task interval in nanoseconds (0 = default 20ms)
    const char* task = nullptr;  // The task that runs it, named in a run-time fault
    bool stopped = false;        // Its task faulted, or is never started: it does not run
};

/**
 * Run program `i` for one cycle of its task. A run-time fault is caught and
 * reported, and every program of that task is stopped, as a PLC stops a
 * faulted task; the other tasks keep running. Returns false on a fault.
 */
inline bool run_program_cycle(ProgramDescriptor* programs, size_t count, size_t i) {
    ProgramDescriptor& prog = programs[i];
    if (prog.stopped) return true;
    strucpp_set_current_task(prog.task);
    try {
        prog.instance->run();
    } catch (const std::exception& e) {
        strucpp_set_current_task(nullptr);
        for (size_t k = 0; k < count; ++k) {
            const bool same_task = prog.task != nullptr && programs[k].task != nullptr &&
                                   std::strcmp(programs[k].task, prog.task) == 0;
            if (k == i || same_task) programs[k].stopped = true;
        }
        fprintf(stdout, "Fault: %s\n", e.what());
        fprintf(stdout, "Stopped %s %s\n", prog.task != nullptr ? "task" : "program",
                prog.task != nullptr ? prog.task : prog.name);
        fflush(stdout);
        return false;
    }
    strucpp_set_current_task(nullptr);
    return true;
}

struct STLineMap {
    int st_line;
    int cpp_start;
    int cpp_end;
};

// =============================================================================
// Terminal Width Helper
// =============================================================================

inline int get_terminal_width() {
#if defined(__unix__) || defined(__APPLE__)
    struct winsize ws;
    if (ioctl(STDOUT_FILENO, TIOCGWINSZ, &ws) == 0 && ws.ws_col > 0) {
        return ws.ws_col;
    }
#endif
    return 120;
}

// =============================================================================
// Line splitting helper
// =============================================================================

inline std::vector<std::string> split_lines(const char* text) {
    std::vector<std::string> lines;
    if (!text) return lines;
    std::string src(text);
    size_t pos = 0;
    while (pos < src.size()) {
        size_t nl = src.find('\n', pos);
        if (nl == std::string::npos) {
            lines.push_back(src.substr(pos));
            break;
        }
        lines.push_back(src.substr(pos, nl - pos));
        pos = nl + 1;
    }
    return lines;
}

// =============================================================================
// Value Display Helpers
// =============================================================================

inline const char* var_type_name(VarTypeTag type) {
    switch (type) {
        case VarTypeTag::BOOL:  return "BOOL";
        case VarTypeTag::SINT:  return "SINT";
        case VarTypeTag::INT:   return "INT";
        case VarTypeTag::DINT:  return "DINT";
        case VarTypeTag::LINT:  return "LINT";
        case VarTypeTag::USINT: return "USINT";
        case VarTypeTag::UINT:  return "UINT";
        case VarTypeTag::UDINT: return "UDINT";
        case VarTypeTag::ULINT: return "ULINT";
        case VarTypeTag::REAL:  return "REAL";
        case VarTypeTag::LREAL: return "LREAL";
        case VarTypeTag::BYTE:  return "BYTE";
        case VarTypeTag::WORD:  return "WORD";
        case VarTypeTag::DWORD: return "DWORD";
        case VarTypeTag::LWORD: return "LWORD";
        case VarTypeTag::TIME:  return "TIME";
        case VarTypeTag::LTIME: return "LTIME";
        case VarTypeTag::STRING: return "STRING";
        default: return "OTHER";
    }
}

/** Calls `use` with a zero of the integer or bit-string type `type`; false for any other type. */
template <typename Use>
inline bool with_integer_type(VarTypeTag type, Use use) {
    switch (type) {
        case VarTypeTag::SINT:  return use(SINT_t{});
        case VarTypeTag::INT:   return use(INT_t{});
        case VarTypeTag::DINT:  return use(DINT_t{});
        case VarTypeTag::LINT:  return use(LINT_t{});
        case VarTypeTag::USINT: return use(USINT_t{});
        case VarTypeTag::UINT:  return use(UINT_t{});
        case VarTypeTag::UDINT: return use(UDINT_t{});
        case VarTypeTag::ULINT: return use(ULINT_t{});
        case VarTypeTag::BYTE:  return use(BYTE_t{});
        case VarTypeTag::WORD:  return use(WORD_t{});
        case VarTypeTag::DWORD: return use(DWORD_t{});
        case VarTypeTag::LWORD: return use(LWORD_t{});
        default: return false;
    }
}

/** The enumerator an enumeration variable holds; null for a value none has. */
inline const EnumMember* current_member(const VarDescriptor& var) {
    const EnumMember* found = nullptr;
    with_integer_type(var.type, [&](auto zero) {
        using V = decltype(zero);
        const V value = static_cast<IECVar<V>*>(var.var_ptr)->get();
        for (size_t i = 0; i < var.member_count && !found; ++i) {
            if (static_cast<V>(var.members[i].value) == value) found = &var.members[i];
        }
        return true;
    });
    return found;
}

/** The text of a variable's value; an enumeration's is dressed by var_value_to_string. */
inline std::string stored_value_to_string(const VarDescriptor& var) {
    const VarTypeTag type = var.type;
    void* const ptr = var.var_ptr;
    char buf[64];
    switch (type) {
        case VarTypeTag::BOOL:  return static_cast<IECVar<BOOL_t>*>(ptr)->get() ? "TRUE" : "FALSE";
        case VarTypeTag::SINT:  return std::to_string(static_cast<IECVar<SINT_t>*>(ptr)->get());
        case VarTypeTag::INT:   return std::to_string(static_cast<IECVar<INT_t>*>(ptr)->get());
        case VarTypeTag::DINT:  return std::to_string(static_cast<IECVar<DINT_t>*>(ptr)->get());
        case VarTypeTag::LINT:  return std::to_string(static_cast<IECVar<LINT_t>*>(ptr)->get());
        case VarTypeTag::USINT: return std::to_string(static_cast<IECVar<USINT_t>*>(ptr)->get());
        case VarTypeTag::UINT:  return std::to_string(static_cast<IECVar<UINT_t>*>(ptr)->get());
        case VarTypeTag::UDINT: return std::to_string(static_cast<IECVar<UDINT_t>*>(ptr)->get());
        case VarTypeTag::ULINT: return std::to_string(static_cast<IECVar<ULINT_t>*>(ptr)->get());
        case VarTypeTag::REAL:  std::snprintf(buf, sizeof(buf), "%.6g", static_cast<IECVar<REAL_t>*>(ptr)->get()); return buf;
        case VarTypeTag::LREAL: std::snprintf(buf, sizeof(buf), "%.10g", static_cast<IECVar<LREAL_t>*>(ptr)->get()); return buf;
        case VarTypeTag::BYTE:  std::snprintf(buf, sizeof(buf), "16#%02X", static_cast<IECVar<BYTE_t>*>(ptr)->get()); return buf;
        case VarTypeTag::WORD:  std::snprintf(buf, sizeof(buf), "16#%04X", static_cast<IECVar<WORD_t>*>(ptr)->get()); return buf;
        case VarTypeTag::DWORD: std::snprintf(buf, sizeof(buf), "16#%08X", static_cast<IECVar<DWORD_t>*>(ptr)->get()); return buf;
        case VarTypeTag::LWORD: std::snprintf(buf, sizeof(buf), "16#%016" PRIX64, static_cast<uint64_t>(static_cast<IECVar<LWORD_t>*>(ptr)->get())); return buf;
        case VarTypeTag::TIME:
        case VarTypeTag::LTIME: {
            // TIME is 32-bit ms, LTIME 64-bit ns
            int64_t ns = type == VarTypeTag::TIME
                ? static_cast<int64_t>(static_cast<IECVar<TIME_t>*>(ptr)->get().raw) * 1000000LL
                : static_cast<IECVar<LTIME_t>*>(ptr)->get();
            if (ns == 0) return "T#0s";
            std::string r = "T#";
            int64_t abs_ns = ns < 0 ? -ns : ns;
            if (ns < 0) r = "-T#";
            if (abs_ns >= 1000000000LL) { r += std::to_string(abs_ns / 1000000000LL) + "s"; abs_ns %= 1000000000LL; }
            if (abs_ns >= 1000000LL) { r += std::to_string(abs_ns / 1000000LL) + "ms"; abs_ns %= 1000000LL; }
            if (abs_ns >= 1000LL) { r += std::to_string(abs_ns / 1000LL) + "us"; abs_ns %= 1000LL; }
            if (abs_ns > 0) r += std::to_string(abs_ns) + "ns";
            return r;
        }
        case VarTypeTag::STRING: {
            // The characters start the variable, up to a NUL or its declared length.
            // They are Windows-1252; the console shows UTF-8.
            const char* str_data = static_cast<const char*>(ptr);
            const void* nul = std::memchr(str_data, 0, var.length);
            const size_t n = nul ? static_cast<size_t>(static_cast<const char*>(nul) - str_data) : var.length;
            std::string utf8(n * 3, '\0');
            utf8.resize(cp1252::to_utf8(str_data, n,
                                        reinterpret_cast<uint8_t*>(&utf8[0]), utf8.size()));
            return std::string("'") + utf8 + "'";
        }
        default: return "<?>";
    }
}

/** The text of a variable's value: `NAME (number)` for an enumerator. */
inline std::string var_value_to_string(const VarDescriptor& var) {
    const std::string stored = stored_value_to_string(var);
    const EnumMember* member = var.member_count > 0 ? current_member(var) : nullptr;
    return member ? std::string(member->name) + " (" + stored + ")" : stored;
}

inline bool var_is_forced(VarTypeTag, void* ptr) {
    return force::is_forced(ptr);
}

/**
 * Reads a whole integer: decimal with an optional sign, or `2#`, `8#`, `16#`
 * or `0x` digits; an underscore may stand between two digits. False when any
 * other text is in it or the value does not fit T.
 */
template <typename T>
inline bool parse_integer(const std::string& text, T& out) {
    size_t i = 0;
    bool negative = false;
    unsigned base = 10;
    const auto starts = [&](const char* prefix) { return text.compare(0, std::strlen(prefix), prefix) == 0; };
    if (starts("16#")) { base = 16; i = 3; }
    else if (starts("0x") || starts("0X")) { base = 16; i = 2; }
    else if (starts("8#")) { base = 8; i = 2; }
    else if (starts("2#")) { base = 2; i = 2; }
    else if (starts("-") || starts("+")) { negative = text[0] == '-'; i = 1; }

    const uint64_t limit = negative
        ? uint64_t{0} - static_cast<uint64_t>(std::numeric_limits<T>::min())
        : static_cast<uint64_t>(std::numeric_limits<T>::max());
    uint64_t magnitude = 0;
    bool after_digit = false;
    for (; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '_' && after_digit) { after_digit = false; continue; }
        unsigned digit = 16;
        if (c >= '0' && c <= '9') digit = static_cast<unsigned>(c - '0');
        else if (c >= 'a' && c <= 'f') digit = static_cast<unsigned>(c - 'a') + 10;
        else if (c >= 'A' && c <= 'F') digit = static_cast<unsigned>(c - 'A') + 10;
        if (digit >= base) return false;
        if (digit > limit || magnitude > (limit - digit) / base) return false;
        magnitude = magnitude * base + digit;
        after_digit = true;
    }
    if (!after_digit) return false;
    out = static_cast<T>(negative ? uint64_t{0} - magnitude : magnitude);
    return true;
}

/** Reads a count or a line number of a command: a whole number from 1. */
inline bool parse_count(const std::string& text, int& out) {
    return parse_integer(text, out) && out >= 1;
}

inline float text_to_real(const char* text, char** end, float) { return std::strtof(text, end); }
inline double text_to_real(const char* text, char** end, double) { return std::strtod(text, end); }

/** Reads a whole real number; false when other text is in it or it is too large for T. */
template <typename T>
inline bool parse_real(const std::string& text, T& out) {
    char* end = nullptr;
    out = text_to_real(text.c_str(), &end, T{});
    if (text.empty() || end != text.c_str() + text.size()) return false;
    // `inf` itself is a value; a number past the range is not
    return !std::isinf(out) || text.find_first_of("0123456789") == std::string::npos;
}

/**
 * Reads `text` as a value of the elementary type `type` and hands it to
 * `use`. False when it is not a value of that type (a STRING is not read here).
 */
template <typename Use>
inline bool with_parsed_value(VarTypeTag type, const std::string& text, Use use) {
    const auto integer = [&](auto value) { return parse_integer(text, value) && (use(value), true); };
    const auto real = [&](auto value) { return parse_real(text, value) && (use(value), true); };
    switch (type) {
        case VarTypeTag::BOOL: {
            const bool on = text == "TRUE" || text == "true" || text == "1";
            if (!on && text != "FALSE" && text != "false" && text != "0") return false;
            use(static_cast<BOOL_t>(on));
            return true;
        }
        case VarTypeTag::LTIME: return integer(LTIME_t{});
        case VarTypeTag::REAL:  return real(REAL_t{});
        case VarTypeTag::LREAL: return real(LREAL_t{});
        case VarTypeTag::TIME: {
            uint32_t ms = 0;
            if (!parse_integer(text, ms)) return false;
            use(TIME_t(ms));
            return true;
        }
        default: return with_integer_type(type, integer);
    }
}

/** Whether two ST names are one: their case (A to Z) does not matter. */
inline bool same_name(const std::string& a, const char* b) {
    const auto upper = [](char c) { return c >= 'a' && c <= 'z' ? static_cast<char>(c - 'a' + 'A') : c; };
    if (a.size() != std::strlen(b)) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        if (upper(a[i]) != upper(b[i])) return false;
    }
    return true;
}

/** Whether a value lies in the variable's subrange, if it is of one. */
template <typename T, typename std::enable_if<std::is_integral<T>::value, int>::type = 0>
inline bool in_subrange(const VarDescriptor& var, T value) {
    return !var.ranged || (value >= static_cast<T>(var.low) && value <= static_cast<T>(var.high));
}
template <typename T, typename std::enable_if<!std::is_integral<T>::value, int>::type = 0>
inline bool in_subrange(const VarDescriptor&, const T&) { return true; }

/**
 * Reads `text` as a value of the variable (no STRING) and hands it to `use`:
 * an enumerator's name, or a value of the type it is stored as.
 */
template <typename Use>
inline bool with_var_value(const VarDescriptor& var, const std::string& text, Use use) {
    for (size_t i = 0; i < var.member_count; ++i) {
        if (!same_name(text, var.members[i].name)) continue;
        return with_integer_type(var.type, [&](auto zero) {
            use(static_cast<decltype(zero)>(var.members[i].value));
            return true;
        });
    }
    bool held = true;
    const bool read = with_parsed_value(var.type, text, [&](auto value) {
        held = in_subrange(var, value);
        if (held) use(value);
    });
    return read && held;
}

/** The bytes of a STRING typed in the REPL, its quotes taken off; false when Windows-1252 lacks a character. */
inline bool parse_string(std::string text, std::string& out) {
    if (text.size() >= 2 && text.front() == '\'' && text.back() == '\'') text = text.substr(1, text.size() - 2);
    // Console input is UTF-8; the STRING stores Windows-1252 bytes.
    out.assign(text.size(), '\0');
    size_t length = 0;
    if (!cp1252::from_utf8(reinterpret_cast<const uint8_t*>(text.data()), text.size(), &out[0], &length)) {
        return false;
    }
    out.resize(length);
    return true;
}

/**
 * Write the value typed as `val`; false when it is no value of the variable's
 * type. A forced variable keeps its forced value: the write is dropped, as a
 * debugger soft write is.
 */
inline bool var_set_value(const VarDescriptor& var, const std::string& val) {
    const bool forced = force::is_forced(var.var_ptr);
    if (var.type != VarTypeTag::STRING) {
        return with_var_value(var, val, [&](auto value) {
            if (!forced) static_cast<IECVar<decltype(value)>*>(var.var_ptr)->set(value);
        });
    }
    std::string text;
    if (!parse_string(val, text)) return false;
    if (forced) return true;
    // Cut at the declared length, as an assignment is
    const size_t len = std::min(text.size(), var.length);
    char* const chars = static_cast<char*>(var.var_ptr);
    std::memcpy(chars, text.data(), len);
    chars[len] = '\0';
    return true;
}

/** Outcome of var_force_value(). */
enum class ForceResult { Ok, InvalidValue, TableFull, TooLong };

/** Record the value typed as `val` as the variable's forced value (force table). */
inline ForceResult var_force_value(const VarDescriptor& var, const std::string& val) {
    force::Status status = force::Status::Ok;
    if (var.type == VarTypeTag::STRING) {
        std::string text;
        if (!parse_string(val, text)) return ForceResult::InvalidValue;
        // Cut at the declared length, as an assignment is; the NUL is forced too
        if (text.size() > var.length) text.resize(var.length);
        if (text.size() >= STRUCPP_FORCE_STRING_BYTES) return ForceResult::TooLong;
        status = force::set(var.var_ptr, text.c_str(), static_cast<uint16_t>(text.size() + 1));
    } else if (!with_var_value(var, val, [&](auto value) {
                   status = force::set(var.var_ptr, &value, sizeof(value));
               })) {
        return ForceResult::InvalidValue;
    }
    return status == force::Status::Ok ? ForceResult::Ok : ForceResult::TableFull;
}

inline void var_unforce(VarTypeTag, void* ptr) {
    force::clear(ptr);
}

// =============================================================================
// Lookup Helpers
// =============================================================================

inline ProgramDescriptor* find_program(ProgramDescriptor* programs, size_t count, const std::string& name) {
    for (size_t i = 0; i < count; ++i) {
        if (same_name(name, programs[i].name)) return &programs[i];
    }
    return nullptr;
}

inline VarDescriptor* find_var(ProgramDescriptor* prog, const std::string& name) {
    for (size_t i = 0; i < prog->var_count; ++i) {
        if (same_name(name, prog->vars[i].name)) return &prog->vars[i];
    }
    return nullptr;
}

inline bool parse_qualified_name(const std::string& input, std::string& prog_name, std::string& var_name) {
    auto dot = input.find('.');
    if (dot == std::string::npos || dot == 0 || dot == input.size() - 1) return false;
    prog_name = input.substr(0, dot);
    var_name = input.substr(dot + 1);
    return true;
}

/**
 * Why `set` and `force` refuse a variable whatever the value is, or "": a
 * constant, or a type the REPL has no text form for (a pointer, a block).
 */
inline std::string write_refusal(const VarDescriptor& var, const std::string& prog, const std::string& name) {
    if (var.constant) return "ERR: " + prog + "." + name + " cannot be written: it is a constant";
    if (var.type == VarTypeTag::OTHER) {
        return "ERR: " + prog + "." + name + " cannot be written: the REPL writes only the elementary types it shows";
    }
    return "";
}

/** The answer to a value the variable cannot take; names the bounds of a subrange. */
inline std::string invalid_value(const VarDescriptor& var, const std::string& text) {
    std::string type = var_type_name(var.type);
    if (var.ranged) {
        with_integer_type(var.type, [&](auto zero) {
            using V = decltype(zero);
            type += "(" + std::to_string(static_cast<V>(var.low)) + ".." +
                    std::to_string(static_cast<V>(var.high)) + ")";
            return true;
        });
    }
    return "ERR: Invalid value for " + type + ": " + text;
}

// =============================================================================
// Shared Command Processor
// =============================================================================
// Processes force/unforce/get/set/list commands and returns a plain-text response.
// Used by both the interactive REPL loop and the IPC command server.
// Returns "OK: <message>" on success or "ERR: <message>" on failure.

inline std::string process_command(
    const std::string& cmd_line,
    ProgramDescriptor* programs,
    size_t program_count)
{
    // Parse command and arguments
    std::string line = cmd_line;
    size_t start = line.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return "ERR: Empty command";
    size_t end = line.find_last_not_of(" \t\r\n");
    line = line.substr(start, end - start + 1);
    if (line.empty()) return "ERR: Empty command";

    size_t sp = line.find(' ');
    std::string cmd = (sp == std::string::npos) ? line : line.substr(0, sp);
    std::string args_str = (sp == std::string::npos) ? "" : line.substr(sp + 1);
    size_t astart = args_str.find_first_not_of(" \t");
    if (astart != std::string::npos) args_str = args_str.substr(astart);
    else args_str.clear();

    // --- get <program>.<var> ---
    if (cmd == "get") {
        if (args_str.empty()) return "ERR: Usage: get <program>.<var>";
        std::string pn, vn;
        if (!parse_qualified_name(args_str, pn, vn)) return "ERR: Invalid format. Use: program.variable";
        auto* prog = find_program(programs, program_count, pn);
        if (!prog) return "ERR: Unknown program: " + pn;
        auto* var = find_var(prog, vn);
        if (!var) return "ERR: Unknown variable: " + vn + " in " + pn;
        bool forced = var_is_forced(var->type, var->var_ptr);
        std::string val = var_value_to_string(*var);
        return std::string("OK: ") + pn + "." + vn + " : " +
            var_type_name(var->type) + " = " + val + (forced ? " [FORCED]" : "");
    }

    // --- set <program>.<var> <value> ---
    if (cmd == "set") {
        size_t vsp = args_str.find(' ');
        if (vsp == std::string::npos) return "ERR: Usage: set <program>.<var> <value>";
        std::string qname = args_str.substr(0, vsp);
        std::string val = args_str.substr(vsp + 1);
        size_t vs = val.find_first_not_of(" \t");
        if (vs != std::string::npos) val = val.substr(vs);
        std::string pn, vn;
        if (!parse_qualified_name(qname, pn, vn)) return "ERR: Invalid format. Use: program.variable";
        auto* prog = find_program(programs, program_count, pn);
        if (!prog) return "ERR: Unknown program: " + pn;
        auto* var = find_var(prog, vn);
        if (!var) return "ERR: Unknown variable: " + vn + " in " + pn;
        const std::string refusal = write_refusal(*var, pn, vn);
        if (!refusal.empty()) return refusal;
        if (var_set_value(*var, val)) {
            return std::string("OK: ") + pn + "." + vn + " = " + var_value_to_string(*var);
        }
        return invalid_value(*var, val);
    }

    // --- force <program>.<var> <value> ---
    if (cmd == "force") {
        size_t vsp = args_str.find(' ');
        if (vsp == std::string::npos) return "ERR: Usage: force <program>.<var> <value>";
        std::string qname = args_str.substr(0, vsp);
        std::string val = args_str.substr(vsp + 1);
        size_t vs = val.find_first_not_of(" \t");
        if (vs != std::string::npos) val = val.substr(vs);
        std::string pn, vn;
        if (!parse_qualified_name(qname, pn, vn)) return "ERR: Invalid format. Use: program.variable";
        auto* prog = find_program(programs, program_count, pn);
        if (!prog) return "ERR: Unknown program: " + pn;
        auto* var = find_var(prog, vn);
        if (!var) return "ERR: Unknown variable: " + vn + " in " + pn;
        const std::string refusal = write_refusal(*var, pn, vn);
        if (!refusal.empty()) return refusal;
        const ForceResult forced = var_force_value(*var, val);
        if (forced == ForceResult::Ok) {
            return std::string("OK: ") + pn + "." + vn + " FORCED = " + var_value_to_string(*var);
        }
        if (forced == ForceResult::TableFull) {
            return "ERR: Force table full (" + std::to_string(force::count()) +
                   " variables forced); unforce one first";
        }
        if (forced == ForceResult::TooLong) {
            return "ERR: The text is too long to force: at most " +
                   std::to_string(STRUCPP_FORCE_STRING_BYTES - 1) + " characters";
        }
        return invalid_value(*var, val);
    }

    // --- unforce <program>.<var> ---
    if (cmd == "unforce") {
        if (args_str.empty()) return "ERR: Usage: unforce <program>.<var>";
        std::string pn, vn;
        if (!parse_qualified_name(args_str, pn, vn)) return "ERR: Invalid format. Use: program.variable";
        auto* prog = find_program(programs, program_count, pn);
        if (!prog) return "ERR: Unknown program: " + pn;
        auto* var = find_var(prog, vn);
        if (!var) return "ERR: Unknown variable: " + vn + " in " + pn;
        var_unforce(var->type, var->var_ptr);
        return std::string("OK: ") + pn + "." + vn + " unforced. Value: " + var_value_to_string(*var);
    }

    // --- unforce_all ---
    if (cmd == "unforce_all") {
        int count = 0;
        for (size_t p = 0; p < program_count; ++p) {
            for (size_t i = 0; i < programs[p].var_count; ++i) {
                if (var_is_forced(programs[p].vars[i].type, programs[p].vars[i].var_ptr)) {
                    var_unforce(programs[p].vars[i].type, programs[p].vars[i].var_ptr);
                    ++count;
                }
            }
        }
        return "OK: Unforced " + std::to_string(count) + " variable(s)";
    }

    // --- list_vars [program] ---
    if (cmd == "list_vars") {
        std::string result = "OK:";
        for (size_t p = 0; p < program_count; ++p) {
            if (!args_str.empty() && !same_name(args_str, programs[p].name)) continue;
            for (size_t i = 0; i < programs[p].var_count; ++i) {
                auto& v = programs[p].vars[i];
                bool forced = var_is_forced(v.type, v.var_ptr);
                result += std::string("\n") + programs[p].name + "." + v.name +
                    " : " + var_type_name(v.type) + " = " +
                    var_value_to_string(v) +
                    (forced ? " [FORCED]" : "");
            }
        }
        return result;
    }

    // --- list_forced ---
    if (cmd == "list_forced") {
        std::string result = "OK:";
        for (size_t p = 0; p < program_count; ++p) {
            for (size_t i = 0; i < programs[p].var_count; ++i) {
                auto& v = programs[p].vars[i];
                if (var_is_forced(v.type, v.var_ptr)) {
                    result += std::string("\n") + programs[p].name + "." + v.name +
                        " : " + var_type_name(v.type) + " = " +
                        var_value_to_string(v);
                }
            }
        }
        return result;
    }

    // --- programs ---
    if (cmd == "programs") {
        std::string result = "OK:";
        for (size_t p = 0; p < program_count; ++p) {
            result += std::string("\n") + programs[p].name +
                " (" + std::to_string(programs[p].var_count) + " vars)";
        }
        return result;
    }

    return "ERR: Unknown command: " + cmd;
}

// =============================================================================
// Colored Output Helpers
// =============================================================================

/** `text` with isocline's markup taken off: a `[` in it is shown, not read as a tag. */
inline std::string plain(const std::string& text) {
    std::string out;
    out.reserve(text.size());
    for (const char c : text) {
        if (c == '[' || c == '\\') out += '\\';
        out += c;
    }
    return out;
}

inline void print_var_line(ProgramDescriptor& prog, VarDescriptor& v) {
    std::string val = plain(var_value_to_string(v));
    bool forced = var_is_forced(v.type, v.var_ptr);

    // Format: "  Program.var : TYPE = value [FORCED]"
    ic_printf("  [b]%s[/].%s : [cyan]%s[/] = ", prog.name, v.name, var_type_name(v.type));

    // Color the value based on type
    if (v.type == VarTypeTag::BOOL) {
        bool bval = static_cast<IECVar<BOOL_t>*>(v.var_ptr)->get();
        ic_printf(bval ? "[green]%s[/]" : "[red]%s[/]", val.c_str());
    } else {
        ic_printf("[green]%s[/]", val.c_str());
    }

    if (forced) {
        ic_printf(" [yellow b] FORCED [/]");
    }
    ic_println("");
}

// =============================================================================
// Tab Completion
// =============================================================================

// Command names
static const char* g_command_names[] = {
    "run", "step", "vars", "get", "set", "force", "unforce",
    "programs", "code", "watch", "dashboard", "help", "quit", "exit", nullptr
};

// Character class: word chars including dot (for Program.Variable)
static bool is_prog_var_char(const char* s, long len) {
    if (len <= 0) return false;
    char c = s[0];
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
           (c >= '0' && c <= '9') || c == '_' || c == '.';
}

// Complete command names
static void complete_commands(ic_completion_env_t* cenv, const char* prefix) {
    ic_add_completions(cenv, prefix, g_command_names);
}

// State passed through completion
struct ReplCompletionState {
    ProgramDescriptor* programs;
    size_t program_count;
};

static ReplCompletionState* g_comp_state = nullptr;

static void complete_prog_var_impl(ic_completion_env_t* cenv, const char* prefix) {
    if (!g_comp_state) return;
    auto* programs = g_comp_state->programs;
    size_t count = g_comp_state->program_count;

    std::string pfx(prefix);
    auto dot = pfx.find('.');
    if (dot == std::string::npos) {
        // Complete program names, append dot
        for (size_t i = 0; i < count; ++i) {
            std::string candidate = std::string(programs[i].name) + ".";
            if (ic_istarts_with(candidate.c_str(), prefix)) {
                // Display just the program name, help shows var count
                char help[64];
                std::snprintf(help, sizeof(help), "%zu variables", programs[i].var_count);
                ic_add_completion_ex(cenv, candidate.c_str(), nullptr, help);
            }
        }
    } else {
        // Complete variable names after the dot
        std::string prog_name = pfx.substr(0, dot);
        auto* prog = find_program(programs, count, prog_name);
        if (!prog) return;
        for (size_t i = 0; i < prog->var_count; ++i) {
            std::string candidate = prog_name + "." + prog->vars[i].name;
            if (ic_istarts_with(candidate.c_str(), prefix)) {
                ic_add_completion_ex(cenv, candidate.c_str(), nullptr, var_type_name(prog->vars[i].type));
            }
        }
    }
}

static void complete_program_names(ic_completion_env_t* cenv, const char* prefix) {
    if (!g_comp_state) return;
    for (size_t i = 0; i < g_comp_state->program_count; ++i) {
        if (ic_istarts_with(g_comp_state->programs[i].name, prefix)) {
            char help[64];
            std::snprintf(help, sizeof(help), "%zu variables", g_comp_state->programs[i].var_count);
            ic_add_completion_ex(cenv, g_comp_state->programs[i].name, nullptr, help);
        }
    }
}

// Complete watch subcommands: "list", "clear", or program.variable names
static void complete_watch_args(ic_completion_env_t* cenv, const char* prefix) {
    // Try "list" and "clear" first
    static const char* watch_subcmds[] = { "list", "clear", nullptr };
    for (const char** s = watch_subcmds; *s; ++s) {
        if (ic_istarts_with(*s, prefix)) {
            ic_add_completion(cenv, *s);
        }
    }
    // Also complete program.variable names
    complete_prog_var_impl(cenv, prefix);
}

// Main completer: dispatches based on context
// Note: `prefix` is the full input up to the cursor position
static void repl_completer(ic_completion_env_t* cenv, const char* prefix) {
    std::string line(prefix);

    // Find the first space to determine if we're on the command or an argument
    size_t first_space = line.find(' ');

    if (first_space == std::string::npos) {
        // Completing the command name
        ic_complete_word(cenv, prefix, complete_commands, nullptr);
    } else {
        // Extract the command
        std::string cmd = line.substr(0, first_space);

        if (cmd == "get" || cmd == "set" || cmd == "force" || cmd == "unforce") {
            // Complete program.variable (dot is part of the word)
            ic_complete_word(cenv, prefix, complete_prog_var_impl, is_prog_var_char);
        } else if (cmd == "watch") {
            // Complete "list", "clear", or program.variable
            ic_complete_word(cenv, prefix, complete_watch_args, is_prog_var_char);
        } else if (cmd == "vars") {
            // Complete program names
            ic_complete_word(cenv, prefix, complete_program_names, nullptr);
        } else if (cmd == "run" || cmd == "step" || cmd == "code" || cmd == "dashboard") {
            // No completion for numeric/free-form arguments
        }
    }
}

// =============================================================================
// Syntax Highlighter
// =============================================================================

static void repl_highlighter(ic_highlight_env_t* henv, const char* input, void* /*arg*/) {
    long len = static_cast<long>(strlen(input));
    if (len == 0) return;

    // Find command end
    long cmd_end = 0;
    while (cmd_end < len && input[cmd_end] != ' ') cmd_end++;

    // Check if it's a valid command
    std::string cmd(input, static_cast<size_t>(cmd_end));
    bool valid = false;
    for (const char** c = g_command_names; *c; ++c) {
        if (cmd == *c) { valid = true; break; }
    }

    if (valid) {
        ic_highlight(henv, 0, cmd_end, "keyword");
    } else if (cmd_end > 0) {
        ic_highlight(henv, 0, cmd_end, "error");
    }

    // Highlight program.variable references after the command
    if (cmd_end < len && (cmd == "get" || cmd == "set" || cmd == "force" || cmd == "unforce" || cmd == "watch")) {
        long arg_start = cmd_end;
        while (arg_start < len && input[arg_start] == ' ') arg_start++;
        if (arg_start < len) {
            long arg_end = arg_start;
            while (arg_end < len && input[arg_end] != ' ') arg_end++;
            // Find the dot
            for (long i = arg_start; i < arg_end; i++) {
                if (input[i] == '.') {
                    ic_highlight(henv, arg_start, i - arg_start, "type");
                    ic_highlight(henv, i + 1, arg_end - i - 1, "italic");
                    break;
                }
            }
        }
    }
}

// =============================================================================
// GCD Helper for Common Tick Time
// =============================================================================

inline int64_t repl_gcd(int64_t a, int64_t b) {
    while (b) { a %= b; std::swap(a, b); }
    return a;
}

/**
 * Gives a program without an interval 20 ms and returns the common tick of
 * those that run: a task that is never started has no part in it.
 */
inline int64_t resolve_intervals(ProgramDescriptor* programs, size_t count) {
    constexpr int64_t DEFAULT_INTERVAL_NS = 20000000LL;
    int64_t tick = 0;
    for (size_t i = 0; i < count; ++i) {
        if (programs[i].interval_ns <= 0) programs[i].interval_ns = DEFAULT_INTERVAL_NS;
        if (!programs[i].stopped) tick = repl_gcd(programs[i].interval_ns, tick);
    }
    return tick > 0 ? tick : DEFAULT_INTERVAL_NS;
}

// =============================================================================
// REPL Entry Point
// =============================================================================

/** Runs the REPL; returns 1 when a task faulted, else 0. */
inline int repl_run(ProgramDescriptor* programs, size_t program_count,
                    const char* st_source = nullptr,
                    const char* cpp_source = nullptr,
                    const STLineMap* line_map = nullptr,
                    size_t line_map_count = 0) {
    const int64_t common_ticktime = resolve_intervals(programs, program_count);

    // Set up isocline
    ic_set_history(".strucpp_history", 200);
    ic_enable_auto_tab(true);
    ic_enable_hint(true);
    ic_set_hint_delay(300);
    ic_enable_brace_matching(false);
    ic_enable_brace_insertion(false);
    ic_enable_multiline(false);
    ic_enable_inline_help(true);

    // Define custom styles
    ic_style_def("keyword", "bold color=ansi-white");
    ic_style_def("type", "color=ansi-cyan");
    ic_style_def("error", "color=ansi-red");

    // Set up completion state (static so the global pointer remains valid)
    static ReplCompletionState comp_state;
    comp_state = { programs, program_count };
    g_comp_state = &comp_state;

    ic_set_default_completer(repl_completer, nullptr);
    ic_set_default_highlighter(repl_highlighter, nullptr);

    // Split source into lines for the code command
    std::vector<std::string> source_lines = split_lines(st_source);
    std::vector<std::string> cpp_lines = split_lines(cpp_source);

    // Build lookup: st_line_number → its C++ lines, from every range of the map
    std::map<int, std::vector<int>> st_to_cpp;
    for (size_t i = 0; i < line_map_count; ++i) {
        std::vector<int>& of_line = st_to_cpp[line_map[i].st_line];
        const int last = std::min(line_map[i].cpp_end, static_cast<int>(cpp_lines.size()));
        for (int cl = std::max(line_map[i].cpp_start, 1); cl <= last; ++cl) of_line.push_back(cl);
    }

    // Watch list: pairs of (program index, var index)
    std::vector<std::pair<size_t, size_t>> watch_list;

    // Welcome banner
    ic_println("");
    ic_println("[b]STruC++ Interactive PLC Test REPL[/]");
    ic_print("[gray]Programs:[/]");
    for (size_t i = 0; i < program_count; ++i) {
        ic_printf(" [b]%s[/][gray](%zu vars)[/]", programs[i].name, programs[i].var_count);
    }
    ic_println("");
    // Show cycle time info
    {
        double tick_ms = static_cast<double>(common_ticktime) / 1000000.0;
        ic_printf("[gray]Cycle:[/] %.3gms", tick_ms);
        if (program_count > 1) {
            ic_print(" [gray](tasks:[/]");
            for (size_t i = 0; i < program_count; ++i) {
                if (programs[i].stopped) { ic_print(" not started"); continue; }
                double int_ms = static_cast<double>(programs[i].interval_ns) / 1000000.0;
                ic_printf(" %.3gms", int_ms);
            }
            ic_print("[gray])[/]");
        }
        ic_println("");
    }
    if (!source_lines.empty()) {
        ic_printf("[gray]Source:[/] %zu lines loaded\n", source_lines.size());
    }
    ic_println("[gray]Type[/] [b]help[/] [gray]for commands,[/] [b]Tab[/] [gray]for completion,[/] [b]Ctrl+R[/] [gray]to search history.[/]");
    ic_println("");

    unsigned long long cycle_count = 0;
    bool faulted = false;

    while (true) {
        // Build prompt with cycle count
        char prompt[64];
        std::snprintf(prompt, sizeof(prompt), "[gray]strucpp[/][cyan][%llu][/]", cycle_count);
        ic_set_prompt_marker("> ", "  ");

        char* raw_line = ic_readline(prompt);
        if (!raw_line) break; // EOF or Ctrl+C/Ctrl+D

        std::string line(raw_line);
        ic_free(raw_line);

        // Trim
        size_t start = line.find_first_not_of(" \t\r\n");
        if (start == std::string::npos) continue;
        size_t end = line.find_last_not_of(" \t\r\n");
        line = line.substr(start, end - start + 1);
        if (line.empty()) continue;

        // Parse command
        size_t sp = line.find(' ');
        std::string cmd = (sp == std::string::npos) ? line : line.substr(0, sp);
        std::string args_str = (sp == std::string::npos) ? "" : line.substr(sp + 1);

        // Trim args
        size_t astart = args_str.find_first_not_of(" \t");
        if (astart != std::string::npos) {
            args_str = args_str.substr(astart);
        } else {
            args_str.clear();
        }

        // --- quit / exit ---
        if (cmd == "quit" || cmd == "exit") {
            ic_printf("[gray]Goodbye. (%llu cycles executed)[/]\n", cycle_count);
            break;
        }

        // --- help ---
        if (cmd == "help") {
            ic_println("[b]Commands:[/]");
            ic_println("  [b]run[/] [cyan]<N>[/]                  Execute N cycles (default 1)");
            ic_println("  [b]step[/]                     Execute one cycle (alias for run 1)");
            ic_println("  [b]vars[/] [cyan]<program>[/]           List variables with current values");
            ic_println("  [b]get[/] [cyan]<program>.<var>[/]      Get variable value");
            ic_println("  [b]set[/] [cyan]<program>.<var> <v>[/]  Set variable value");
            ic_println("  [b]force[/] [cyan]<program>.<var> <v>[/] Force variable to value");
            ic_println("  [b]unforce[/] [cyan]<program>.<var>[/]  Remove forcing");
            ic_println("  [b]programs[/]                 List program instances");
            ic_println("  [b]code[/] [cyan][line] [end][/]        Show ST/C++ side-by-side (or ST only)");
            ic_println("  [b]watch[/] [cyan]<program>.<var>[/]    Add variable to watch list");
            ic_println("  [b]watch list[/]               Show watched variables");
            ic_println("  [b]watch clear[/]              Clear watch list");
            ic_println("  [b]dashboard[/]                Show overview (variables + source)");
            ic_println("  [b]help[/]                     Show this help");
            ic_println("  [b]quit[/] / [b]exit[/]              Exit");
            ic_println("");
            ic_println("[gray]Keyboard shortcuts: Tab=complete, Up/Down=history, Ctrl+R=search[/]");
            continue;
        }

        // --- programs ---
        if (cmd == "programs") {
            for (size_t i = 0; i < program_count; ++i) {
                ic_printf("  [b]%s[/] [gray](%zu variables)[/]\n", programs[i].name, programs[i].var_count);
            }
            continue;
        }

        // --- run [N] / step ---
        if (cmd == "run" || cmd == "step") {
            int n = 1;
            if (cmd == "run" && !args_str.empty() && !parse_count(args_str, n)) {
                ic_println("[red]Usage: run \\[N], where N is 1 or more[/]");
                continue;
            }
            for (int c = 0; c < n; ++c) {
                __CURRENT_TIME_NS += common_ticktime;
                for (size_t i = 0; i < program_count; ++i) {
                    int64_t divisor = programs[i].interval_ns / common_ticktime;
                    if (divisor <= 0 || (cycle_count % static_cast<unsigned long long>(divisor)) == 0) {
                        if (!run_program_cycle(programs, program_count, i)) faulted = true;
                    }
                }
                cycle_count++;
            }
            ic_printf("[green]Executed %d cycle(s).[/] Total: [cyan]%llu[/]\n", n, cycle_count);
            // Show watch list after run/step if non-empty
            if (!watch_list.empty()) {
                ic_println("  [gray]--- watch ---[/]");
                for (auto& wp : watch_list) {
                    print_var_line(programs[wp.first], programs[wp.first].vars[wp.second]);
                }
            }
            continue;
        }

        // --- vars, get, set, force, unforce, programs ---
        // Delegate to shared process_command() for data commands
        if (cmd == "vars" || cmd == "get" || cmd == "set" ||
            cmd == "force" || cmd == "unforce" || cmd == "programs" ||
            cmd == "list_vars" || cmd == "list_forced" || cmd == "unforce_all") {
            // For interactive "vars", map to "list_vars" to use the shared processor
            std::string effective_line = line;
            if (cmd == "vars") {
                effective_line = "list_vars" + (args_str.empty() ? "" : " " + args_str);
            }
            std::string result = process_command(effective_line, programs, program_count);
            // Display with isocline coloring
            if (result.substr(0, 3) == "OK:") {
                std::string msg = result.substr(3);
                if (!msg.empty() && msg[0] == ' ') msg = msg.substr(1);
                if (!msg.empty()) {
                    ic_printf("[green]%s[/]\n", plain(msg).c_str());
                }
            } else if (result.substr(0, 4) == "ERR:") {
                std::string msg = result.substr(4);
                if (!msg.empty() && msg[0] == ' ') msg = msg.substr(1);
                ic_printf("[red]%s[/]\n", plain(msg).c_str());
            } else {
                ic_println(plain(result).c_str());
            }
            continue;
        }

        // --- code [line] [end] ---
        if (cmd == "code") {
            if (source_lines.empty()) {
                ic_println("[red]No source code embedded in this binary.[/]");
                continue;
            }
            size_t from_line = 1;
            size_t to_line = source_lines.size();
            if (!args_str.empty()) {
                // Parse "line" or "line end"
                const size_t sp2 = args_str.find(' ');
                const size_t second = args_str.find_first_not_of(' ', sp2);
                int first_line = 0;
                int last_line = 0;
                if (!parse_count(args_str.substr(0, sp2), first_line) ||
                    (second != std::string::npos && !parse_count(args_str.substr(second), last_line))) {
                    ic_println("[red]Usage: code \\[line] \\[end], both 1 or more[/]");
                    continue;
                }
                if (second == std::string::npos) {
                    // One line: with 7 lines around it
                    from_line = static_cast<size_t>(first_line > 7 ? first_line - 7 : 1);
                    to_line = static_cast<size_t>(first_line) + 7;
                } else {
                    from_line = static_cast<size_t>(first_line);
                    to_line = static_cast<size_t>(last_line);
                }
                if (to_line > source_lines.size()) to_line = source_lines.size();
            }

            // Side-by-side display if C++ source and line map are available
            if (!cpp_lines.empty() && !st_to_cpp.empty()) {
                int term_w = get_terminal_width();
                int half = (term_w - 3) / 2;  // 3 for " | " separator
                if (half < 20) half = 20;

                // Compute line number widths
                int st_num_w = 1;
                { size_t n = source_lines.size(); while (n >= 10) { st_num_w++; n /= 10; } }
                int cpp_num_w = 1;
                { size_t n = cpp_lines.size(); while (n >= 10) { cpp_num_w++; n /= 10; } }

                int st_text_w = half - st_num_w - 4;  // "NNN | text"
                int cpp_text_w = half - cpp_num_w - 4;
                if (st_text_w < 10) st_text_w = 10;
                if (cpp_text_w < 10) cpp_text_w = 10;

                // Header
                std::string st_hdr = "ST";
                std::string cpp_hdr = "C++";
                // Pad ST header to fill left column
                while (static_cast<int>(st_hdr.size()) < half) st_hdr += ' ';
                ic_printf("[b]%s[/] | [b]%s[/]\n", st_hdr.c_str(), cpp_hdr.c_str());

                // Print separator line
                std::string sep(static_cast<size_t>(half), '-');
                ic_printf("[gray]%s-+-%s[/]\n", sep.c_str(), sep.c_str());

                for (size_t i = from_line; i <= to_line && i <= source_lines.size(); ++i) {
                    int st_line_num = static_cast<int>(i);
                    const std::string& st_text = source_lines[i - 1];

                    auto it = st_to_cpp.find(st_line_num);
                    if (it != st_to_cpp.end()) {
                        const std::vector<int>& cpp_of_line = it->second;

                        // First row: ST line on left, first C++ line on right
                        std::string st_display = st_text;
                        if (static_cast<int>(st_display.size()) > st_text_w) {
                            st_display = st_display.substr(0, static_cast<size_t>(st_text_w - 1)) + "~";
                        }
                        // Pad ST side to fill column
                        int st_content_len = st_num_w + 3 + static_cast<int>(st_display.size());
                        std::string st_pad(static_cast<size_t>(std::max(0, half - st_content_len)), ' ');

                        if (!cpp_of_line.empty()) {
                            const int cpp_start = cpp_of_line.front();
                            std::string cpp_text = cpp_lines[static_cast<size_t>(cpp_start - 1)];
                            if (static_cast<int>(cpp_text.size()) > cpp_text_w) {
                                cpp_text = cpp_text.substr(0, static_cast<size_t>(cpp_text_w - 1)) + "~";
                            }
                            ic_printf("[gray]%*d | [/]%s%s [gray]|[/] [gray]%*d | [/]%s\n",
                                st_num_w, st_line_num, plain(st_display).c_str(), st_pad.c_str(),
                                cpp_num_w, cpp_start, plain(cpp_text).c_str());
                        } else {
                            ic_printf("[gray]%*d | [/]%s%s [gray]|[/]\n",
                                st_num_w, st_line_num, plain(st_display).c_str(), st_pad.c_str());
                        }

                        // Additional C++ lines (blank ST side)
                        for (size_t k = 1; k < cpp_of_line.size(); ++k) {
                            const int cl = cpp_of_line[k];
                            std::string cpp_text = cpp_lines[static_cast<size_t>(cl - 1)];
                            if (static_cast<int>(cpp_text.size()) > cpp_text_w) {
                                cpp_text = cpp_text.substr(0, static_cast<size_t>(cpp_text_w - 1)) + "~";
                            }
                            std::string blank_left(static_cast<size_t>(half), ' ');
                            ic_printf("%s [gray]|[/] [gray]%*d | [/]%s\n",
                                blank_left.c_str(), cpp_num_w, cl, plain(cpp_text).c_str());
                        }
                    } else {
                        // No C++ mapping — ST line only
                        std::string st_display = st_text;
                        if (static_cast<int>(st_display.size()) > st_text_w) {
                            st_display = st_display.substr(0, static_cast<size_t>(st_text_w - 1)) + "~";
                        }
                        int st_content_len = st_num_w + 3 + static_cast<int>(st_display.size());
                        std::string st_pad(static_cast<size_t>(std::max(0, half - st_content_len)), ' ');
                        ic_printf("[gray]%*d | [/]%s%s [gray]|[/]\n",
                            st_num_w, st_line_num, plain(st_display).c_str(), st_pad.c_str());
                    }
                }
            } else {
                // Fallback: ST-only display (existing behavior)
                int num_width = 1;
                { size_t n = to_line; while (n >= 10) { num_width++; n /= 10; } }
                for (size_t i = from_line; i <= to_line && i <= source_lines.size(); ++i) {
                    ic_printf("[gray]%*zu | [/]%s\n", num_width, i, plain(source_lines[i - 1]).c_str());
                }
            }
            continue;
        }

        // --- watch [program.var | list | clear] ---
        if (cmd == "watch") {
            if (args_str.empty() || args_str == "list") {
                if (watch_list.empty()) {
                    ic_println("[gray]Watch list is empty. Use: watch <program>.<var>[/]");
                } else {
                    ic_println("  [gray]--- watch ---[/]");
                    for (auto& wp : watch_list) {
                        print_var_line(programs[wp.first], programs[wp.first].vars[wp.second]);
                    }
                }
                continue;
            }
            if (args_str == "clear") {
                watch_list.clear();
                ic_println("[green]Watch list cleared.[/]");
                continue;
            }
            // Add a variable to the watch list
            std::string pn, vn;
            if (!parse_qualified_name(args_str, pn, vn)) {
                ic_println("[red]Usage: watch <program>.<var> | watch list | watch clear[/]");
                continue;
            }
            // Find program index
            size_t prog_idx = SIZE_MAX;
            for (size_t i = 0; i < program_count; ++i) {
                if (same_name(pn, programs[i].name)) { prog_idx = i; break; }
            }
            if (prog_idx == SIZE_MAX) { ic_printf("[red]Unknown program: %s[/]\n", plain(pn).c_str()); continue; }
            // Find var index
            size_t var_idx = SIZE_MAX;
            for (size_t i = 0; i < programs[prog_idx].var_count; ++i) {
                if (same_name(vn, programs[prog_idx].vars[i].name)) { var_idx = i; break; }
            }
            if (var_idx == SIZE_MAX) { ic_printf("[red]Unknown variable: %s in %s[/]\n", plain(vn).c_str(), pn.c_str()); continue; }
            // Check for duplicates
            bool dup = false;
            for (auto& wp : watch_list) {
                if (wp.first == prog_idx && wp.second == var_idx) { dup = true; break; }
            }
            if (!dup) {
                watch_list.push_back({prog_idx, var_idx});
            }
            ic_printf("[green]Watching:[/] %s.%s\n", pn.c_str(), vn.c_str());
            continue;
        }

        // --- dashboard ---
        if (cmd == "dashboard") {
            // Clear screen
            ic_print("\033[2J\033[H");
            ic_printf("[b]--- STruC++ Dashboard (Cycle: %llu) ---[/]\n\n", cycle_count);

            // Programs summary
            ic_print("[b]Programs:[/]");
            for (size_t i = 0; i < program_count; ++i) {
                ic_printf(" %s (%zu vars)", programs[i].name, programs[i].var_count);
            }
            ic_println("");

            // Variables
            ic_println("\n[b]--- Variables ---[/]");
            for (size_t p = 0; p < program_count; ++p) {
                for (size_t i = 0; i < programs[p].var_count; ++i) {
                    print_var_line(programs[p], programs[p].vars[i]);
                }
            }

            // Source (abbreviated to first 20 lines)
            if (!source_lines.empty()) {
                ic_println("\n[b]--- Source ---[/]");
                size_t max_lines = source_lines.size() < 20 ? source_lines.size() : 20;
                int num_width = 1;
                { size_t n = source_lines.size(); while (n >= 10) { num_width++; n /= 10; } }
                for (size_t i = 0; i < max_lines; ++i) {
                    ic_printf("[gray]%*zu | [/]%s\n", num_width, i + 1, plain(source_lines[i]).c_str());
                }
                if (source_lines.size() > 20) {
                    ic_printf("[gray]  ... (%zu more lines)[/]\n", source_lines.size() - 20);
                }
            }

            ic_println("\n[gray]Type any command to continue.[/]");
            continue;
        }

        ic_printf("[red]Unknown command: %s[/]. Type [b]help[/] for available commands.\n", plain(cmd).c_str());
    }

    g_comp_state = nullptr;
    return faulted ? 1 : 0;
}

} // namespace strucpp
