CREATE TABLE "enrollment_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"church_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"phone_e164" text NOT NULL,
	"ministry_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
	"unavailable_service_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
	"note" text,
	"consent_granted" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"person_id" uuid,
	"decided_by_account_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollment_requests_phone_uq" UNIQUE("enrollment_id","phone_e164"),
	CONSTRAINT "enrollment_requests_status" CHECK ("enrollment_requests"."status" in ('pending', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"church_id" uuid NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"message" text,
	"month" text,
	"closes_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"created_by_account_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollments_code_unique" UNIQUE("code"),
	CONSTRAINT "enrollments_church_id_uq" UNIQUE("church_id","id"),
	CONSTRAINT "enrollments_month" CHECK ("enrollments"."month" is null or "enrollments"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "duties" ADD COLUMN "coordination_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "enrollment_requests" ADD CONSTRAINT "enrollment_requests_church_id_churches_id_fk" FOREIGN KEY ("church_id") REFERENCES "public"."churches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_requests" ADD CONSTRAINT "enrollment_requests_decided_by_account_id_accounts_id_fk" FOREIGN KEY ("decided_by_account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_requests" ADD CONSTRAINT "enrollment_requests_church_id_enrollment_id_enrollments_church_id_id_fk" FOREIGN KEY ("church_id","enrollment_id") REFERENCES "public"."enrollments"("church_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_requests" ADD CONSTRAINT "enrollment_requests_church_id_person_id_people_church_id_id_fk" FOREIGN KEY ("church_id","person_id") REFERENCES "public"."people"("church_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_church_id_churches_id_fk" FOREIGN KEY ("church_id") REFERENCES "public"."churches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_created_by_account_id_accounts_id_fk" FOREIGN KEY ("created_by_account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "enrollment_requests_church_status_idx" ON "enrollment_requests" USING btree ("church_id","status");--> statement-breakpoint
CREATE INDEX "enrollments_church_idx" ON "enrollments" USING btree ("church_id");--> statement-breakpoint
UPDATE "duties" SET "coordination_only" = true WHERE "kind" = 'sermon' OR "name" ~* '^(serm[aã]o|eucarist|credo|avisos?|b[eê]n[cç][aã]o)';
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Guiar algum momento de oração da liturgia (como a confissão) ou fazer as leituras bíblicas. Os textos chegam antes pelo app.' WHERE "description" IS NULL AND lower("name") = lower('Liturgia');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Cantar ou tocar no culto. É preciso ter alguma experiência com canto ou com um instrumento.' WHERE "description" IS NULL AND lower("name") = lower('Louvor');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Cuidar das projeções na TV durante o culto.' WHERE "description" IS NULL AND lower("name") = lower('Mídia');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Fotos, vídeos e artes do culto para as redes da igreja. Não precisa saber fazer tudo.' WHERE "description" IS NULL AND lower("name") = lower('Mídias Sociais');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Fazer o café e o chá (a gente ensina), organizar a mesa e, no fim, recolher, lavar e guardar.' WHERE "description" IS NULL AND lower("name") = lower('Café da Manhã');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Preparar a mesa da ceia, acender e apagar as velas, guardar tudo no fim e ajudar a preparar a igreja nos tempos litúrgicos.' WHERE "description" IS NULL AND lower("name") = lower('Sodalício');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Cuidar da dinâmica do culto: púlpito, água para quem prega, apoio na ceia, salão, cadeiras e organização no fim.' WHERE "description" IS NULL AND lower("name") = lower('Serviço Dominical');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Limpeza e manutenção da igreja durante a semana ou no sábado.' WHERE "description" IS NULL AND lower("name") = lower('Limpeza');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Organizar a lojinha depois da ceia, guardar no fim e anotar as saídas.' WHERE "description" IS NULL AND lower("name") = lower('Lojinha');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Receber quem chega e ajudar visitantes a se acomodar.' WHERE "description" IS NULL AND lower("name") = lower('Recepção');
--> statement-breakpoint
UPDATE "ministries" SET "description" = 'Acompanhar as crianças durante o culto.' WHERE "description" IS NULL AND lower("name") = lower('Crianças');
