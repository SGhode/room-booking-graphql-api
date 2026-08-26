import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  await prisma.booking.deleteMany();
  await prisma.resource.deleteMany();

  const roomA = await prisma.resource.create({
    data: { name: "Room A — Falcon", capacity: 8 },
  });
  const roomB = await prisma.resource.create({
    data: { name: "Room B — Osprey", capacity: 4 },
  });
  await prisma.resource.create({ data: { name: "Desk 12", capacity: 1 } });

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const at = (hour: number, dayOffset = 0) =>
    new Date(today.getTime() + dayOffset * 86_400_000 + hour * 3_600_000);

  await prisma.booking.create({
    data: {
      resourceId: roomA.id,
      title: "Sprint planning",
      startTime: at(9),
      endTime: at(10),
    },
  });
  await prisma.booking.create({
    data: {
      resourceId: roomA.id,
      title: "1:1 with manager",
      startTime: at(10), // back-to-back with the booking above
      endTime: at(10.5),
    },
  });
  await prisma.booking.create({
    data: {
      resourceId: roomB.id,
      title: "Cancelled interview (slot is free)",
      startTime: at(14),
      endTime: at(15),
      status: "CANCELLED",
    },
  });

  console.log("Seeded:", { roomA: roomA.id, roomB: roomB.id });
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
