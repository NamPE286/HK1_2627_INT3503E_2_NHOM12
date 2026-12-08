<script lang="ts">
    import { LogIn, LogOut, RefreshCw, ShieldAlert } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";

    const probes = ["401", "404", "409"] as const;

    function updateBase() {
        ide.api.setBaseUrl(ide.apiBase);
        ide.checkGateway();
    }
</script>

<div class="pane">
    <div class="pane-header">ACCOUNT & BACKEND</div>

    <div class="pane-section">
        <div class="pane-section-title">BACKEND API</div>
        <div class="row">
            <input class="ide-input" bind:value={ide.apiBase} placeholder="http://localhost:8080" />
            <button class="ide-icon-btn refresh-btn" onclick={updateBase} title="Check Backend API">
                <RefreshCw size={14} />
            </button>
        </div>
        <div class="status-line">
            Status:
            <span class:online={ide.gatewayStatus === "online"}>
                {ide.gatewayStatus.toUpperCase()}
            </span>
        </div>
    </div>

    <div class="pane-section">
        <div class="pane-section-title">AUTHENTICATION</div>
        {#if ide.isAuthenticated}
            <p class="signed-in">Signed in as <strong>{ide.email}</strong></p>
            <button class="ide-btn secondary" onclick={() => ide.logout()}>
                <LogOut size={13} />
                <span>Sign Out</span>
            </button>
        {:else}
            <input class="ide-input" type="email" bind:value={ide.email} placeholder="Email" />
            <input class="ide-input" type="password" bind:value={ide.password} placeholder="Password" />
            <input class="ide-input" bind:value={ide.fullName} placeholder="Full Name" />
            <button class="ide-btn" onclick={() => ide.loginOrRegister()} disabled={ide.authBusy}>
                <LogIn size={13} />
                <span>{ide.authBusy ? "Signing in…" : "Sign In / Register"}</span>
            </button>
        {/if}
    </div>

    <div class="pane-section">
        <div class="pane-section-title">DIAGNOSTIC PROBES</div>
        <div class="probe-grid">
            {#each probes as code}
                <button class="ide-btn secondary" onclick={() => ide.runProbe(code)}>
                    <ShieldAlert size={12} />
                    <span>Probe {code}</span>
                </button>
            {/each}
        </div>
    </div>
</div>

<style>
    .row {
        display: flex;
        gap: 4px;
    }
    .refresh-btn {
        background: var(--bg-input);
        color: var(--text);
        padding: 4px 6px;
        border-radius: 2px;
    }
    .probe-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
    }
    .status-line {
        font-size: 11px;
        color: var(--text-muted);
    }
    .status-line .online {
        color: var(--ok);
        font-weight: 600;
    }
    .signed-in {
        margin: 0;
        font-size: 11px;
        color: var(--accent-link);
    }
</style>
