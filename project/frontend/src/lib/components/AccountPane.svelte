<script lang="ts">
    import { LogIn, LogOut, RefreshCw, ShieldAlert } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";

    function updateBase() {
        ide.api.baseUrl = ide.apiBase.replace(/\/+$/, "");
        ide.checkGateway();
    }
</script>

<div class="pane">
    <div class="pane-header">ACCOUNT & BACKEND</div>

    <div class="section">
        <div class="section-title">BACKEND API</div>
        <div class="row">
            <input class="input" bind:value={ide.apiBase} placeholder="http://localhost:8080" />
            <button class="icon-btn" onclick={updateBase} title="Check Backend API">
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

    <div class="section">
        <div class="section-title">AUTHENTICATION</div>
        {#if ide.isAuthenticated}
            <p class="muted">Signed in as <strong>{ide.email}</strong></p>
            <button class="btn secondary" onclick={() => ide.logout()}>
                <LogOut size={13} />
                <span>Sign Out</span>
            </button>
        {:else}
            <input class="input" type="email" bind:value={ide.email} placeholder="Email" />
            <input class="input" type="password" bind:value={ide.password} placeholder="Password" />
            <input class="input" bind:value={ide.fullName} placeholder="Full Name" />
            <button
                class="btn"
                onclick={() => ide.loginOrRegister()}
                disabled={ide.authBusy}
            >
                <LogIn size={13} />
                <span>{ide.authBusy ? "Signing in…" : "Sign In / Register"}</span>
            </button>
        {/if}
    </div>

    <div class="section">
        <div class="section-title">DIAGNOSTIC PROBES</div>
        <div class="probe-grid">
            <button class="btn secondary" onclick={() => ide.runProbe("401")}>
                <ShieldAlert size={12} />
                <span>Probe 401</span>
            </button>
            <button class="btn secondary" onclick={() => ide.runProbe("404")}>
                <ShieldAlert size={12} />
                <span>Probe 404</span>
            </button>
            <button class="btn secondary" onclick={() => ide.runProbe("409")}>
                <ShieldAlert size={12} />
                <span>Probe 409</span>
            </button>
        </div>
    </div>
</div>

<style>
    .pane {
        display: flex;
        flex-direction: column;
        height: 100%;
        overflow-y: auto;
        font-size: 12px;
        color: #cccccc;
    }
    .pane-header {
        padding: 8px 12px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.05em;
        color: #bbbbbb;
    }
    .section {
        padding: 8px 12px;
        border-top: 1px solid #2b2b2b;
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .section-title {
        font-size: 10px;
        font-weight: 700;
        color: #858585;
        letter-spacing: 0.06em;
    }
    .row {
        display: flex;
        gap: 4px;
    }
    .input {
        width: 100%;
        background: #3c3c3c;
        border: 1px solid #3c3c3c;
        color: #cccccc;
        padding: 4px 6px;
        font-size: 12px;
        border-radius: 2px;
        box-sizing: border-box;
    }
    .icon-btn {
        background: #3c3c3c;
        border: none;
        color: #cccccc;
        padding: 4px 6px;
        border-radius: 2px;
        cursor: pointer;
        display: flex;
        align-items: center;
    }
    .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        background: #0e639c;
        color: #ffffff;
        border: none;
        padding: 5px 8px;
        font-size: 12px;
        border-radius: 2px;
        cursor: pointer;
    }
    .btn.secondary {
        background: #3c3c3c;
        color: #cccccc;
    }
    .btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .probe-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
    }
    .status-line {
        font-size: 11px;
        color: #858585;
    }
    .status-line .online {
        color: #4ec9b0;
        font-weight: 600;
    }
    .muted {
        margin: 0;
        font-size: 11px;
        color: #9cdcfe;
    }
</style>
