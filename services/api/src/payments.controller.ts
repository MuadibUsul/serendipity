import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { DEPLOYED } from "@serendipity/config";
import type { Environment } from "@serendipity/config";
import type { PaymentRepository, PushNotifier } from "@serendipity/db";
import { PaymentCallbackRejected } from "@serendipity/payments";
import type { PaymentProvider, SandboxPaymentProvider } from "@serendipity/payments";
import type { FastifyRequest } from "fastify";

import type { Callers } from "./callers.js";
import { isUuid } from "./callers.js";
import { ApiError } from "./errors.js";
import type { Metrics } from "./metrics.js";
import {
  APP_ENV,
  CALLERS,
  CLOCK,
  METRICS,
  PAID_BOOKING_ENABLED,
  PAYMENTS_REPO,
  PAYMENT_PROVIDER,
  PAYMENT_SANDBOX,
  PUSH_NOTIFIER,
} from "./tokens.js";
import { traceOf } from "./tracing.js";

function readHeaders(request: FastifyRequest): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    out[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
  }
  return out;
}

@Controller("v1")
export class PaymentsController {
  constructor(
    @Inject(PAYMENTS_REPO) private readonly payments: PaymentRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(PAYMENT_SANDBOX) private readonly sandbox: SandboxPaymentProvider | null,
    @Inject(PAID_BOOKING_ENABLED) private readonly paidBookingEnabled: boolean,
    @Inject(APP_ENV) private readonly env: Environment,
    @Inject(CALLERS) private readonly callers: Callers,
    @Inject(CLOCK) private readonly clock: () => Date,
    @Inject(METRICS) private readonly metrics: Metrics,
    @Inject(PUSH_NOTIFIER) private readonly push: PushNotifier,
  ) {}

  private async caller(request: FastifyRequest): Promise<string> {
    const caller = await this.callers.callerOf(request.headers);
    if (caller === null) throw new ApiError("unauthenticated");
    return caller;
  }

  private context(request: FastifyRequest): { traceId?: string } {
    const trace = traceOf(request);
    return trace === undefined ? {} : { traceId: trace.traceId };
  }

  @Get("dates/:id/payment")
  @Header("cache-control", "no-store")
  async status(@Req() request: FastifyRequest, @Param("id") id: string) {
    const caller = await this.caller(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const view = await this.payments.forUserDate(caller, id);
    if (view === null) throw new ApiError("not_found");
    return {
      date_id: view.dateId,
      date_state: view.dateState,
      starts_at: view.startsAt?.toISOString() ?? null,
      amount_minor: view.amountMinor,
      currency: view.currency,
      cancel_rule: view.cancelRule,
      paid_booking_enabled: this.paidBookingEnabled,
      order:
        view.order === null
          ? null
          : {
              id: view.order.id,
              state: view.order.state,
              provider: view.order.provider,
              provider_order_id: view.order.providerOrderId,
              paid_at: view.order.paidAt?.toISOString() ?? null,
            },
      refund:
        view.refund === null
          ? null
          : {
              id: view.refund.id,
              amount_minor: view.refund.amountMinor,
              state: view.refund.state,
              reason: view.refund.reason,
              settled_at: view.refund.settledAt?.toISOString() ?? null,
            },
    };
  }

  @Post("dates/:id/payment")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async createPayment(@Req() request: FastifyRequest, @Param("id") id: string) {
    const caller = await this.caller(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const now = this.clock();
    const ctx = this.context(request);

    if (!this.paidBookingEnabled) {
      const outcome = await this.payments.confirmFreeBooking(caller, id, now, ctx);
      if (outcome.kind === "not_found") throw new ApiError("not_found");
      if (outcome.kind === "wrong_state") {
        throw new ApiError("conflict", "Payment confirmation is not open in this date state.");
      }
      if (outcome.dateState === "CONFIRMED") {
        void this.push.notifyDate(id, "date_confirmed");
      }
      return { mode: "free", date_state: outcome.dateState };
    }

    let outcome;
    try {
      outcome = await this.payments.createOrder(caller, id, this.provider, now, ctx);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("unavailable", "Payment service is temporarily unavailable.", {
        cause: error,
      });
    }
    if (outcome.kind === "not_found") throw new ApiError("not_found");
    if (outcome.kind === "wrong_state") {
      throw new ApiError("conflict", "Payment is not open until both people accept.");
    }
    return {
      mode: "paid",
      order: {
        id: outcome.order.id,
        state: outcome.order.state,
        provider: outcome.order.provider,
        provider_order_id: outcome.order.providerOrderId,
        amount_minor: outcome.order.amountMinor,
        currency: outcome.order.currency,
      },
      checkout_url: outcome.checkoutUrl,
    };
  }

  @Post("dates/:id/cancel")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async cancel(@Req() request: FastifyRequest, @Param("id") id: string) {
    const caller = await this.caller(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    let outcome;
    try {
      outcome = await this.payments.cancelAndRefund(
        caller,
        id,
        "user_cancel",
        this.provider,
        this.clock(),
        this.context(request),
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("unavailable", "Payment refund service is temporarily unavailable.", {
        cause: error,
      });
    }
    if (outcome.kind === "not_found") throw new ApiError("not_found");
    if (outcome.kind === "wrong_state") {
      throw new ApiError("conflict", "This date can no longer be cancelled.");
    }
    void this.push.notifyDate(id, "date_cancelled");
    return {
      date_state: outcome.dateState,
      refund_minor: outcome.refundMinor,
      percentage: outcome.percentage,
      tier: outcome.tier,
    };
  }

  @Post("payments/webhook/:provider")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async webhook(
    @Req() request: FastifyRequest,
    @Param("provider") providerName: string,
    @Body() body: unknown,
  ) {
    if (providerName === "unconfigured" || providerName !== this.provider.name) {
      throw new ApiError("not_found");
    }
    const rawBuf = (request as { rawBody?: Buffer | string }).rawBody;
    const raw =
      typeof rawBuf === "string"
        ? rawBuf
        : Buffer.isBuffer(rawBuf)
          ? rawBuf.toString("utf8")
          : typeof body === "string"
            ? body
            : JSON.stringify(body ?? {});
    const now = this.clock();
    let event;
    try {
      event = this.provider.parseWebhook(readHeaders(request), raw, now);
    } catch (error) {
      if (error instanceof PaymentCallbackRejected) {
        this.metrics.observePaymentWebhook("rejected");
        throw new ApiError("invalid_request", `Webhook rejected: ${error.reason}.`);
      }
      throw error;
    }
    const outcome = await this.payments.recordWebhookAndSettle(
      providerName,
      event,
      true,
      now,
      this.context(request),
    );
    if (outcome.kind === "not_found") {
      this.metrics.observePaymentWebhook("rejected");
      throw new ApiError("not_found");
    }
    if (outcome.kind === "mismatch") {
      this.metrics.observePaymentWebhook("mismatch");
      throw new ApiError("invalid_request", "Webhook amount or currency does not match order.");
    }
    if (outcome.kind === "duplicate") {
      this.metrics.observePaymentWebhook("duplicate");
      return { status: "duplicate" };
    }
    this.metrics.observePaymentWebhook("processed");
    if (outcome.dateState === "CONFIRMED") {
      void this.push.notifyProviderOrder(providerName, event.providerOrderId, "date_confirmed");
    }
    return {
      status: "processed",
      date_state: outcome.dateState,
      order_state: outcome.orderState,
    };
  }

  @Post("dates/:id/payment/sandbox/pay")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async sandboxPay(@Req() request: FastifyRequest, @Param("id") id: string) {
    if (DEPLOYED.includes(this.env) || this.sandbox === null) {
      throw new ApiError("not_found");
    }
    const caller = await this.caller(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const status = await this.payments.forUserDate(caller, id);
    if (status === null) throw new ApiError("not_found");
    if (status.order?.providerOrderId === null || status.order?.providerOrderId === undefined) {
      throw new ApiError("conflict", "Create a payment order first.");
    }
    const now = this.clock();
    const hook = this.sandbox.simulateWebhook(
      status.order.providerOrderId,
      "payment.succeeded",
      now,
    );
    const event = this.sandbox.parseWebhook(hook.headers, hook.body, now);
    const outcome = await this.payments.recordWebhookAndSettle(
      this.sandbox.name,
      event,
      true,
      now,
      this.context(request),
    );
    if (outcome.kind !== "processed") {
      return { status: outcome.kind };
    }
    this.metrics.observePaymentWebhook("processed");
    if (outcome.dateState === "CONFIRMED") {
      void this.push.notifyDate(id, "date_confirmed");
    }
    return {
      status: "processed",
      date_state: outcome.dateState,
      order_state: outcome.orderState,
    };
  }
}
