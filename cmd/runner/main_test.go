package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseRegQueryOutputPreservesSpaces(t *testing.T) {
	sample := "\r\nHKEY_CURRENT_USER\\Environment\r\n    WORKSPACE_ROOT    REG_SZ    .\r\n    DSH_HOME    REG_EXPAND_SZ    C:\\Program Files\\Deepseek Harness\r\n"
	if got := parseRegQueryOutput(sample, "WORKSPACE_ROOT"); got != `.` {
		t.Fatalf("expected ., got %q", got)
	}
	if got := parseRegQueryOutput(sample, "DSH_HOME"); got != `C:\Program Files\Deepseek Harness` {
		t.Fatalf("expected C:\\Program Files\\Deepseek Harness, got %q", got)
	}
	if got := parseRegQueryOutput(sample, "WORKSPACE"); got != "" {
		t.Fatalf("prefix collision should not match WORKSPACE_ROOT, got %q", got)
	}
}

func TestResolveEffectiveDshHomeFindsHyphenOrUnderscoreRepo(t *testing.T) {
	tmp := t.TempDir()
	portableDir := filepath.Join(tmp, "ComputerMCP-Portable")
	hyphenDsh := filepath.Join(tmp, "Deepseek-harness")
	if err := os.MkdirAll(portableDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(hyphenDsh, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(hyphenDsh, "tsconfig.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}

	if got := resolveEffectiveDshHome("", portableDir, []string{hyphenDsh, filepath.Join(tmp, "Deepseek_harness")}); got != hyphenDsh {
		t.Fatalf("expected %q, got %q", hyphenDsh, got)
	}
	// Even if configured points to portableDir (no tsconfig.json), prefer candidate with tsconfig.json
	if got := resolveEffectiveDshHome(portableDir, portableDir, []string{hyphenDsh}); got != hyphenDsh {
		t.Fatalf("expected fallback from portableDir to %q, got %q", hyphenDsh, got)
	}
}
